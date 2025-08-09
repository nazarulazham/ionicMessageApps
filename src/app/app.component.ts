import { Component } from '@angular/core';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: false,
})
// src/app/app.component.ts

export class AppComponent {
  constructor() {
    const deviceId = this.getOrCreateDeviceId();
    console.log('Device ID:', deviceId);
  }

  private getOrCreateDeviceId(): string {
    let id = localStorage.getItem('deviceId');

    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('deviceId', id);
    }

    return id;
  }
}

