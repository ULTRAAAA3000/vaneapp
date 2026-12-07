const hook = require('./hook');

module.exports = hook({
  key: 'new_published_post',
  label: 'New Published Post',
  description: 'Triggers when a post is published on one of your channels.',
  event: 'post.published',
  status: 'sent',
  sample: {
    id: '33333333-3333-4333-8333-333333333333',
    groupId: '44444444-4444-4444-8444-444444444444',
    channelId: '11111111-1111-4111-8111-111111111111',
    channelName: 'My channel',
    platform: 'telegram',
    content: 'Hello from Vane',
    mediaUrl: null,
    mediaKind: null,
    scheduledAt: '2026-10-20T09:00:00.000Z',
    attempts: 1,
    error: null,
    sentAt: '2026-10-20T09:00:10.000Z',
    url: 'https://t.me/mychannel/77',
  },
});
