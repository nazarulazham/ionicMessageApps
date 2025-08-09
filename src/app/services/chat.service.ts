// connection-messaging.service.ts
import { Injectable } from '@angular/core';
import { Database } from '@angular/fire/database';
import {
  ref,
  set,
  push,
  onValue,
  get,
  child,
  remove,
  DatabaseReference,
} from 'firebase/database';
import { Observable } from 'rxjs';

export type Role = 'main' | 'sub';

export interface ChatMessage {
  id?: string;
  senderId: string;
  senderRole?: Role;
  text: string;
  timestamp: number;
  meta?: any;
}

@Injectable({
  providedIn: 'root',
})
export class ConnectionMessagingService {

  private readonly CONNECTIONS_ROOT = 'connections';
  private readonly MESSAGES_ROOT = 'messages';

  constructor(private db: Database) { }

  getOrCreateDeviceId(): string {
    let id = sessionStorage.getItem('deviceId');
    if (!id) {
      id = crypto?.randomUUID?.() ?? this._generateSimpleId();
      sessionStorage.setItem('deviceId', id);
    }
    return id;
  }

  private _generateSimpleId(): string {
    return 'dev-' + Math.random().toString(36).slice(2, 11);
  }


  async connectSubToMain(subId: string, mainId: string): Promise<void> {
    const subRef = ref(this.db, `connections/subs/${subId}`);
    const subSnapshot = await get(subRef);

    if (subSnapshot.exists()) {
      const existingMain = subSnapshot.val();
      if (existingMain && existingMain !== mainId) {
        throw new Error(`Sub ${subId} is already connected to another main (${existingMain}).`);
      }
      return;
    }

    // Add sub under main
    await set(ref(this.db, `connections/mains/${mainId}/subs/${subId}`), true);

    // Link sub to main
    await set(subRef, mainId);
  }

  async getSubsForMain(mainId: string): Promise<string[]> {
    const subsRef = ref(this.db, `connections/mains/${mainId}/subs`);
    const snap = await get(subsRef);
    if (!snap.exists()) return [];
    const subs = snap.val();
    return Object.keys(subs).filter(subId => subs[subId]);
  }

  async disconnectSubFromMain(mainId: string, subId: string): Promise<void> {
    await set(ref(this.db, `connections/subs/${subId}`), null);
    await set(ref(this.db, `connections/mains/${mainId}/subs/${subId}`), null);
  }

  async addSubToMain(mainId: string, subId: string): Promise<void> {
    return this.connectSubToMain(mainId, subId);
  }

  async removeSubFromMain(mainId: string, subId: string): Promise<void> {
    return this.disconnectSubFromMain(mainId, subId);
  }

  subDevicesList(mainId: string): Observable<string[]> {
    const path = `${this.CONNECTIONS_ROOT}/mainDevices/${mainId}/connectedSubs`;
    const dbRef = ref(this.db, path);

    return new Observable((observer) => {
      const unsub = onValue(dbRef, (snap) => {
        const val = snap.val() || {};
        observer.next(Object.keys(val).filter(k => val[k] && val[k].connected !== false));
      }, (err) => {
        observer.error(err);
      });

      return () => unsub(); // unsubscribe when observer unsubscribes
    });
  }

  async getMainForSub(subId: string): Promise<string | null> {
    const snap = await get(ref(this.db, `connections/subs/${subId}`));
    return snap.exists() ? snap.val() : null;
  }

  private messagesRoomRef(mainId: string): DatabaseReference {
    return ref(this.db, `${this.MESSAGES_ROOT}/${mainId}/msgs`);
  }

  async sendMessageFromSub(subId: string, text: string, meta?: any): Promise<void> {
    const mainId = await this.getMainForSub(subId);
    if (!mainId) throw new Error('Sub is not connected to a main device.');

    const msg: ChatMessage = {
      senderId: subId,
      text,
      timestamp: Date.now(),
      ...(meta !== undefined ? { meta } : {})
    };

    const roomRef = this.messagesRoomRef(mainId);
    const newRef = push(roomRef);
    await set(newRef, msg);

    // Forward this message from main to all other subs (except sender)
    const subs = await this.getSubsForMain(mainId);
    const forwardMsg: ChatMessage = {
      senderId: subId,
      senderRole: 'sub',
      text,
      timestamp: Date.now(),
      ...(meta !== undefined ? { meta } : {})
    };

    for (const sub of subs) {
      if (sub === subId) continue; // skip sender sub

      const subMsgRef = ref(this.db, `messages/${sub}/msgs`);
      const subNewRef = push(subMsgRef);
      await set(subNewRef, forwardMsg);
    }
  }

  async sendMessageFromMain(mainId: string, text: string, meta?: any): Promise<void> {
    const msg: ChatMessage = {
      senderId: mainId,
      senderRole: 'main',
      text,
      timestamp: Date.now(),
      ...(meta !== undefined ? { meta } : {})
    };

    const roomRef = this.messagesRoomRef(mainId);
    const newRef = push(roomRef);
    await set(newRef, msg);
  }

  subscribeToMessages(mainId: string, callback: (msgs: ChatMessage[]) => void) {
    const roomRef = this.messagesRoomRef(mainId);
    return onValue(roomRef, (snap) => {
      const val = snap.val() || {};
      // val is map of pushKey => msg
      const msgs: ChatMessage[] = Object.entries(val).map(([k, v]: any) => {
        return { id: k, ...(v as ChatMessage) };
      }).sort((a, b) => a.timestamp - b.timestamp);
      callback(msgs);
    }, (err) => {
      console.error('subscribeToMessages error', err);
      callback([]);
    });
  }

  subscribeToMessagesIncremental(mainId: string, onNewMessage: (msg: ChatMessage) => void) {
    const roomRef = this.messagesRoomRef(mainId);
    return onValue(roomRef, (snap) => {
      const val = snap.val() || {};
      Object.entries(val).forEach(([k, v]: any) => {
        onNewMessage({ id: k, ...(v as ChatMessage) });
      });
    });
  }


  async removeMain(mainId: string): Promise<void> {
    // remove main record and its connectedSubs
    await set(ref(this.db, `${this.CONNECTIONS_ROOT}/mainDevices/${mainId}`), null);
    // optionally remove messages
    await set(ref(this.db, `${this.MESSAGES_ROOT}/${mainId}`), null);
  }

  async removeSub(subId: string): Promise<void> {
    const mainId = await this.getMainForSub(subId);
    if (mainId) {
      await set(ref(this.db, `${this.CONNECTIONS_ROOT}/mainDevices/${mainId}/connectedSubs/${subId}`), null);
    }
    await set(ref(this.db, `${this.CONNECTIONS_ROOT}/subDevices/${subId}`), null);
  }

  removeSubDevice(mainId: string, subId: string) {
    const subsRef = ref(this.db, `connections/${mainId}/subs/${subId}`);
    return remove(subsRef); // from Firebase Realtime Database
  }

}
