import * as recollection from 'dsh-recollection';

export { RECALL_USAGE } from 'dsh-recollection';
export default async function configure({ mount }) {
  await mount(recollection, { enabled: true, diagnostics: false });
}
