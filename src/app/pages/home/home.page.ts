import { Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { ConnectionMessagingService, ChatMessage } from 'src/app/services/chat.service';
import { SharedModule } from 'src/app/shared/shared.module';

@Component({
  selector: 'app-home',
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
  imports: [SharedModule],
})
export class HomePage implements OnInit, OnDestroy {
  deviceId = '';
  mainDeviceId = '';                   
  isMainDevice = false;                
  role: 'main' | 'sub' = 'sub';         
  mainIdInput = '';                    
  currentMainId: string | null = null; 
  connectedSubs: string[] = [];        

  messages: ChatMessage[] = [];
  newMessage = '';

  private subsSub: Subscription | null = null;
  private mainRoomUnsub: (() => void) | null = null;
  private subPrivateUnsub: (() => void) | null = null;

  constructor(private svc: ConnectionMessagingService) {}

  ngOnInit(): void {
    this.deviceId = this.svc.getOrCreateDeviceId();
    this.mainDeviceId = this.deviceId;

    const storedMain = sessionStorage.getItem('mainId') || localStorage.getItem('mainId');
    if (storedMain) {
      this.currentMainId = storedMain;
      this.role = (this.currentMainId === this.deviceId) ? 'main' : 'sub';
    }

    this.isMainDevice = this.role === 'main';

    if (this.currentMainId) {
      if (this.isMainDevice) {
        // Main device listens only on the main shared room
        this.listenToMainRoom(this.currentMainId);
        this.subscribeSubsList(this.currentMainId);
      } else {
        // Sub device listens to:
        // 1) main shared room (to get messages from main)
        this.listenToMainRoom(this.currentMainId);
        // 2) its own private message path for forwarded sub messages
        this.listenToSubPrivateRoom(this.deviceId);
      }
    }
  }

  // Listen on main shared message room (mainId)
  private listenToMainRoom(mainId: string) {
    this.clearMainRoomSubscription();
    this.mainRoomUnsub = this.svc.subscribeToMessages(mainId, (msgs) => {
      // For sub devices, these are messages from main or itself
      this.updateMessages(msgs);
    });
  }

  // Listen on private sub message room (deviceId) for forwarded sub messages from main
  private listenToSubPrivateRoom(subId: string) {
    this.clearSubPrivateSubscription();
    this.subPrivateUnsub = this.svc.subscribeToMessages(subId, (msgs) => {
      // These are forwarded messages from main about other subs
      this.mergeForwardedMessages(msgs);
    });
  }

  private updateMessages(msgs: ChatMessage[]) {
    // Overwrite messages with main room messages
    this.messages = msgs.sort((a,b) => a.timestamp - b.timestamp);
    this.scrollToBottom();
  }

  private mergeForwardedMessages(forwardedMsgs: ChatMessage[]) {
    // Add forwarded messages that are NOT already in the messages list
    const existingIds = new Set(this.messages.map(m => m.id));
    let updated = false;
    for (const fMsg of forwardedMsgs) {
      if (!existingIds.has(fMsg.id)) {
        this.messages.push(fMsg);
        updated = true;
      }
    }
    if (updated) {
      this.messages.sort((a,b) => a.timestamp - b.timestamp);
      this.scrollToBottom();
    }
  }

  async setAsMain(): Promise<void> {
    const myId = this.deviceId;
    localStorage.setItem('mainId', myId);
    sessionStorage.removeItem('mainId');
    this.currentMainId = myId;
    this.role = 'main';
    this.isMainDevice = true;

    this.listenToMainRoom(this.currentMainId);
    this.subscribeSubsList(this.currentMainId);
  }

  async connectAsSub(): Promise<void> {
    if (!this.mainIdInput?.trim()) {
      alert('Enter Main Device ID to connect');
      return;
    }
    const mainId = this.mainIdInput.trim();
    const subId = this.deviceId;

    try {
      // Note argument order swapped to (subId, mainId) per your service
      await this.svc.connectSubToMain(subId, mainId);  
      localStorage.setItem('mainId', mainId);
      sessionStorage.setItem('mainId', mainId);
      this.currentMainId = mainId;
      this.role = 'sub';
      this.isMainDevice = false;

      this.listenToMainRoom(mainId);
      this.listenToSubPrivateRoom(this.deviceId);

      alert('Connected to main: ' + mainId);
    } catch (err: any) {
      console.error(err);
      alert('Failed to connect: ' + (err.message || err));
    }
  }

  async disconnectAsSub(): Promise<void> {
    if (!this.currentMainId) return;
    try {
      await this.svc.disconnectSubFromMain(this.currentMainId, this.deviceId);
      localStorage.removeItem('mainId');
      sessionStorage.removeItem('mainId');
      this.currentMainId = null;
      this.role = 'sub';
      this.isMainDevice = false;

      this.clearMainRoomSubscription();
      this.clearSubPrivateSubscription();

      alert('Disconnected from main');
    } catch (err: any) {
      console.error(err);
      alert('Failed to disconnect: ' + (err.message || err));
    }
  }

  async send(): Promise<void> {
    if (!this.newMessage.trim() || !this.currentMainId) return;

    const text = this.newMessage.trim();
    if (this.isMainDevice) {
      await this.svc.sendMessageFromMain(this.currentMainId, text);
    } else {
      await this.svc.sendMessageFromSub(this.deviceId, text);
    }

    this.newMessage = '';
  }

  private scrollToBottom() {
    setTimeout(() => {
      const el = document.querySelector('.chat-container');
      if (el) el.scrollTo({ top: (el as HTMLElement).scrollHeight, behavior: 'smooth' });
    }, 100);
  }

  private subscribeSubsList(mainId: string) {
    if (this.subsSub) {
      this.subsSub.unsubscribe();
      this.subsSub = null;
    }
    this.subsSub = this.svc.subDevicesList(mainId).subscribe((list) => {
      this.connectedSubs = list;
      console.log('Connected subs updated:', list);
    });
  }

  private clearMainRoomSubscription() {
    if (this.mainRoomUnsub) {
      try { this.mainRoomUnsub(); } catch {}
      this.mainRoomUnsub = null;
    }
  }

  private clearSubPrivateSubscription() {
    if (this.subPrivateUnsub) {
      try { this.subPrivateUnsub(); } catch {}
      this.subPrivateUnsub = null;
    }
  }

  ngOnDestroy(): void {
    if (this.subsSub) { this.subsSub.unsubscribe(); this.subsSub = null; }
    this.clearMainRoomSubscription();
    this.clearSubPrivateSubscription();
  }

  removeSub(subId: string) {
    if (!this.isMainDevice) return;
    this.svc.removeSubDevice(this.deviceId, subId)
      .then(() => {
        console.log(`Sub-device ${subId} removed`);
      })
      .catch(err => {
        console.error('Error removing sub-device:', err);
      });
  }

  async removeAllSubs() {
    if (!this.isMainDevice) return;
  
    const subsCopy = [...this.connectedSubs];
    
    for (const subId of subsCopy) {
      try {
        await this.svc.removeSubDevice(this.deviceId, subId);
        console.log(`Removed sub ${subId}`);
      } catch (err) {
        console.error(`Failed to remove sub ${subId}`, err);
      }
    }
  }
}
