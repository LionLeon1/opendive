import type { OpenDiveAPI } from '../shared/ipc';

declare global {
  interface Window {
    opendive: OpenDiveAPI;
  }
}

export {};
