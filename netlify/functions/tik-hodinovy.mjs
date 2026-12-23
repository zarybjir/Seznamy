// Záloha pro případ, že externí plánovač neběží. Tentýž tik jako /api/tik.
import { serverNaNetlify } from '../../server/netlify.mjs';

export default async () => { console.log('tik', await serverNaNetlify().tik()); };

export const config = { schedule: '@hourly' };
