/** Must be imported before any Cesium module: static assets (Workers, Assets, Widgets, ThirdParty) live under /cesium. */
(globalThis as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL ??= "/cesium";
export {};
