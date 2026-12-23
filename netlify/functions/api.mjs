import { serverNaNetlify } from '../../server/netlify.mjs';

export default (req) => serverNaNetlify().obsluz(req);

export const config = { path: '/api/*' };
