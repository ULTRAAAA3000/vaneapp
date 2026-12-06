const { BASE } = require('./lib');

module.exports = {
  type: 'custom',
  fields: [
    {
      key: 'api_key',
      label: 'API Key',
      type: 'password',
      required: true,
      helpText: 'Create a key in the [Vane dashboard](https://post.vaneapp.dev/#api) under **API keys** (choose **Zapier** under *Used with*). Start with a key that begins with `cpost_test_`: nothing is posted or counted. Real posts need a `cpost_live_` key and a plan with API access, see [pricing](https://vaneapp.dev/pricing).',
    },
  ],
  test: { url: `${BASE}/me` },
  connectionLabel: '{{json.key.name}} ({{json.plan}}, {{json.key.mode}})',
};
