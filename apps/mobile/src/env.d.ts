/**
 * The build-time settings Expo inlines into the app (`EXPO_PUBLIC_*`; P6-02). None is secret:
 * they are addresses every copy of the app carries.
 * @module mobile
 */
declare namespace NodeJS {
  interface ProcessEnv {
    /** The API's address, e.g. `https://api.zkzok.com`; the web build goes through `/api`. */
    EXPO_PUBLIC_API_URL?: string;
    /** The web admin's address, for what the phone leaves to it (sign-up, a new store). */
    EXPO_PUBLIC_ADMIN_URL?: string;
  }
}
