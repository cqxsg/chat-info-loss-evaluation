import configure from './setup.mjs';
import provider from '../scripted-provider.mjs';
export default async function setup(services) {
  await configure(services);
  return provider(services);
}
