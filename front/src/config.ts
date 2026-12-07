export const localDevelopment = import.meta.env.DEV && import.meta.env.VITE_LOCAL_DEV_MODE === '1';
export const appName = import.meta.env.VITE_APP_NAME || 'KokoAuth';
export const headerName = import.meta.env.VITE_HEADER_NAME || 'GridSpace';
