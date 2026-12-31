import { defineCheck } from './registry';

defineCheck({
  name: 'llm-live',
  title: 'Live provider diagnostic unavailable',
  description: 'The local fixture provides no credentials.',
  async run() {
    throw new Error('This diagnostic has been retired. Use the provider connection test in Settings.');
  },
});
