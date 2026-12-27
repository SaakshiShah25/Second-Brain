// Is this the app from a phone's store, not the website? Both stores want plans sold inside an app to use their own billing, so
// there the plan and usage are shown with no pay button and no link to pay. Opened by the store app, the first page's referrer
// says so; it is remembered while the app is open.
const KEY = 'confia_phone_app'

export function isPhoneApp(): boolean {
  if ((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return true
  try {
    if (document.referrer.startsWith('android-app://')) sessionStorage.setItem(KEY, '1')
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    return document.referrer.startsWith('android-app://')
  }
}
