import { storage } from 'wxt/utils/storage';

/** Whether the user closed the empty sidebar's import button. It never comes back on this device. */
export const importHintDismissedStore = storage.defineItem<boolean>('local:importHintDismissed', { fallback: false });
