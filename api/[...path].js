// Vercel serverless API adapter for the routes previously mounted only by Express.
// Runtime credentials are read from Vercel environment variables and never returned.
import { createVercelApiHandler } from '../shared/vercelApi.mjs';

const handler = createVercelApiHandler();
export default async function apiHandler(req, res) {
  return handler(req, res);
}
