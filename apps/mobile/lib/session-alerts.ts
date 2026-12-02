export const LOGIN_HERE_ALERT = {
  title: 'Logged in here',
  message: "You're now logged in here. This phone is your active device.",
  button: 'Continue',
} as const;

// No alert for the OLD phone on force-logout. PRD 5.2/5.3: it is logged out
// silently and returns to the splash screen.
