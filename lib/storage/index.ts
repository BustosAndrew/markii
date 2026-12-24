import "server-only";

/**
 * File storage for the app. The implementation is in `./blob`, apart from the
 * `server-only` guard so that scripts (`storage:check`, `store:import`) use the
 * same code instead of a second copy. Import from here everywhere else.
 */
export * from "./blob";
