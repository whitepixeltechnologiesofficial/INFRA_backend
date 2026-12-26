// Small secrets in the phone's own key store (Android Keystore / iOS Keychain).
// Readable after the first unlock, on this phone only: never copied to a new
// phone by a cloud backup.
import * as SecureStore from 'expo-secure-store';

const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const secure = {
  get: (key: string): Promise<string | null> => SecureStore.getItemAsync(key, opts),
  set: (key: string, value: string): Promise<void> => SecureStore.setItemAsync(key, value, opts),
  remove: (key: string): Promise<void> => SecureStore.deleteItemAsync(key, opts),
};
