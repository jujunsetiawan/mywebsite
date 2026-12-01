import { loadBeatMap } from '../content/beat-map.ts';

export const GET = async () => Response.json(await loadBeatMap());
