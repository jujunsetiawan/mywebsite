import { FILM_STORAGE_KEYS } from './adapters/storage.ts';
import { REDUCED_MOTION_QUERY } from './core/capability.ts';
import { MOTION_MODES } from './core/store.ts';

// Keep these exact bytes in sync with the SHA-256 source in public/_headers.
export const FILM_BOOT = `(()=>{const d=document.documentElement.dataset;d.tier='cinematic';let m;try{m=localStorage.getItem(${JSON.stringify(FILM_STORAGE_KEYS.motion)})}catch{}if(!${JSON.stringify(MOTION_MODES)}.includes(m)){m='full';try{if(matchMedia(${JSON.stringify(REDUCED_MOTION_QUERY)}).matches)m='reduced'}catch{}}d.motion=m})();`;
