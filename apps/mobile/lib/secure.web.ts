// Only for running the phone app in a browser during tests. Not secure storage.
export const secure = {
  get: async (key: string): Promise<string | null> => window.localStorage.getItem(`m.${key}`),
  set: async (key: string, value: string): Promise<void> => window.localStorage.setItem(`m.${key}`, value),
  remove: async (key: string): Promise<void> => window.localStorage.removeItem(`m.${key}`),
};
