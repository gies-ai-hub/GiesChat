const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createModels, createMailingMethods } = require('@librechat/data-schemas');
const {
  findRecipients,
  buildPayload,
  inlineImages,
  renderUpdate,
  greetingName,
  assertSendable,
  deliver,
} = require('../send-update');

const update = {
  id: '2026-10',
  edition: 'October 2026',
  subject: "What's new in GiesChat",
  preheader: 'Drafts keep up with your changes.',
  headline: 'Drafts now keep up with your changes',
  intro: { faculty: 'For the agents you run.', all: 'Items marked Faculty are for teachers.' },
  clip: {
    gif: 'updates/2026-10/main.gif',
    mp4: 'updates/2026-10/main.mp4',
    alt: 'Before and after',
    caption: 'Before: silent. After: told.',
  },
  changes: [
    { title: 'Drafts keep up', body: 'TAs see the change.', faculty: true },
    { title: 'Newer models', body: 'Chat runs on GPT-6 Luna.' },
  ],
  commits: '5f2935877..cde97da4c',
};

let mongod;
let models;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  models = createModels(mongoose);
  const { User, SystemGrant, Agent } = models;
  const [prof, , ortiz, visitor, tester, lee, park, kim, nguyen] = await User.create([
    { email: 'mchen@illinois.edu', name: 'Maria Chen', provider: 'openid', role: 'USER' },
    { email: 'admin@illinois.edu', name: 'Admin', provider: 'openid', role: 'ADMIN' },
    { email: 'sortiz2@illinois.edu', name: 'Sam Ortiz', provider: 'openid', role: 'USER' },
    { email: 'visitor@illinois.edu', name: 'Embed guest', provider: 'guest', role: 'USER' },
    { email: 'prof-embed@example.com', name: 'Prof Embed', provider: 'local', role: 'USER' },
    { email: 'jlee@illinois.edu', name: 'June Lee', provider: 'openid', role: 'USER' },
    { email: 'apark@illinois.edu', name: 'Ana Park', provider: 'openid', role: 'USER' },
    { email: 'rkim@illinois.edu', name: 'Ray Kim', provider: 'openid', role: 'USER' },
    { email: 'mnguyen@illinois.edu', name: 'Mai Nguyen', provider: 'openid', role: 'USER' },
  ]);
  const agent = { provider: 'Azure OpenAI', model: 'gpt-6-luna' };
  await Agent.create([
    {
      ...agent,
      id: 'agent_dash',
      name: 'Case Coach',
      author: lee._id,
      createdVia: 'dashboard',
      coOwners: [nguyen._id],
      coAdmins: [park._id],
      collaborators: [ortiz._id, visitor._id],
    },
    { ...agent, id: 'agent_side', name: 'Side panel agent', author: kim._id },
  ]);
  await SystemGrant.create([
    { principalType: 'user', principalId: prof._id, capability: 'access:admin' },
    { principalType: 'user', principalId: tester._id, capability: 'access:admin' },
    { principalType: 'role', principalId: 'ADMIN', capability: 'access:admin' },
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('findRecipients', () => {
  it('reaches faculty by grant, by role, or on a dashboard agent, and never guests or non-Illinois accounts', async () => {
    const faculty = await findRecipients('faculty');
    expect(faculty.map((user) => user.email).sort()).toEqual([
      'admin@illinois.edu',
      'apark@illinois.edu',
      'jlee@illinois.edu',
      'mchen@illinois.edu',
      'mnguyen@illinois.edu',
      'sortiz2@illinois.edu',
    ]);
  });

  it('reaches every Illinois account for "all"', async () => {
    const all = await findRecipients('all');
    expect(all.map((user) => user.email).sort()).toEqual([
      'admin@illinois.edu',
      'apark@illinois.edu',
      'jlee@illinois.edu',
      'mchen@illinois.edu',
      'mnguyen@illinois.edu',
      'rkim@illinois.edu',
      'sortiz2@illinois.edu',
    ]);
  });
});

describe('buildPayload', () => {
  it('gives faculty their intro and no tags, and everyone else tags on teacher-only items', () => {
    const faculty = buildPayload(update, 'faculty', 'https://gieschat.azurewebsites.net/');
    expect(faculty.intro).toBe('For the agents you run.');
    expect(faculty.changes.map((change) => change.tagged)).toEqual([false, false]);
    expect(faculty.clip.gifUrl).toBe(
      'https://gieschat.azurewebsites.net/docs/updates/2026-10/main.gif',
    );

    const all = buildPayload(update, 'all', 'https://gieschat.azurewebsites.net');
    expect(all.intro).toBe('Items marked Faculty are for teachers.');
    expect(all.changes.map((change) => [change.number, change.tagged, change.wide])).toEqual([
      [1, true, false],
      [2, false, false],
    ]);
    const odd = buildPayload(
      { ...update, changes: [...update.changes, { title: 'Third', body: 'Spans the row.' }] },
      'all',
      'https://gieschat.azurewebsites.net',
    );
    expect(odd.changes.map((change) => change.wide)).toEqual([false, false, true]);
    expect(faculty.opening).toBeUndefined();
    expect(buildPayload({ ...update, opening: 'Stay warm.' }, 'all', 'https://x').opening).toBe(
      'Stay warm.',
    );
  });

  it('links the blog post only when the update has one', () => {
    const base = 'https://gieschat.azurewebsites.net';
    expect(buildPayload(update, 'all', base).postUrl).toBeNull();
    const posted = buildPayload({ ...update, post: 'blog/2027-01-14.html' }, 'all', base);
    expect(posted.postUrl).toBe(`${base}/docs/blog/2027-01-14.html`);
    expect(renderUpdate(posted)).toContain(`href="${base}/docs/blog/2027-01-14.html"`);
    expect(renderUpdate(buildPayload(update, 'all', base))).not.toContain('/docs/blog/');
  });
});

describe('inline clip', () => {
  it('points the sent email at the attached GIF, which is the published clip', () => {
    const payload = buildPayload(update, 'faculty', 'https://gieschat.azurewebsites.net', {
      inline: true,
    });
    expect(payload.clip.gifUrl).toBe('cid:update-clip.gif');
    expect(payload.clip.mp4Url).toBe(
      'https://gieschat.azurewebsites.net/docs/updates/2026-10/main.mp4',
    );
    const [gif] = inlineImages(update);
    expect(gif).toMatchObject({ contentId: 'update-clip.gif', contentType: 'image/gif' });
    expect(Buffer.from(gif.contentInBase64, 'base64').subarray(0, 6).toString()).toBe('GIF89a');
    expect(inlineImages({ ...update, clip: undefined })).toEqual([]);
  });
});

describe('change pictures', () => {
  it('shows a picture on a change, widens every card, and attaches it inline when sent', () => {
    const base = 'https://gieschat.azurewebsites.net';
    const image = { src: 'updates/2026-11/websites.png', alt: 'Saved websites', width: 600 };
    const pictured = { ...update, changes: [update.changes[0], { ...update.changes[1], image }] };

    const web = buildPayload(pictured, 'all', base);
    expect(web.changes.map((change) => change.wide)).toEqual([true, true]);
    expect(web.changes[0].image).toBeNull();
    expect(web.changes[1].image).toEqual({
      url: `${base}/docs/updates/2026-11/websites.png`,
      alt: 'Saved websites',
      width: 600,
    });

    const sent = buildPayload(pictured, 'all', base, { inline: true });
    expect(sent.changes[1].image.url).toBe('cid:update-image-2.png');
    const [gif, png] = inlineImages(pictured);
    expect(gif.contentId).toBe('update-clip.gif');
    expect(png).toMatchObject({ contentId: 'update-image-2.png', contentType: 'image/png' });
    expect(Buffer.from(png.contentInBase64, 'base64').subarray(1, 4).toString()).toBe('PNG');

    const html = renderUpdate(sent);
    expect(html).toContain('src="cid:update-image-2.png"');
    expect(html).toContain('alt="Saved websites"');
  });
});

describe('renderUpdate', () => {
  it('shows number tiles only when the update has them, and promises a clip only when there is one', () => {
    const plain = renderUpdate(buildPayload(update, 'faculty', 'https://x.test'));
    expect(plain).not.toContain('class="stat"');
    expect(plain).toContain('quick clip');
    const stats = [{ value: '65', label: 'people have signed in' }];
    const html = renderUpdate(
      buildPayload({ ...update, clip: undefined, stats }, 'faculty', 'https://x.test'),
    );
    expect(html).toContain('people have signed in');
    expect(html).not.toContain('quick clip');
  });

  it('shows the request box, with its address as a link, only when the update has one', () => {
    expect(renderUpdate(buildPayload(update, 'faculty', 'https://x.test'))).not.toContain(
      'mailto:',
    );
    const items = [
      { title: 'Try our model?', body: 'Tell us.' },
      { title: 'Know a professor?', body: 'Ask them to write.' },
    ];
    const ask = { items, email: 'team@x.test' };
    const html = renderUpdate(buildPayload({ ...update, ask }, 'faculty', 'https://x.test'));
    expect(html).toContain('Try our model?');
    expect(html).toContain('Know a professor?');
    expect(html).toContain('href="mailto:team@x.test"');
  });

  it('escapes every value, so update text cannot inject markup', () => {
    const payload = buildPayload(
      { ...update, headline: '<script>alert(1)</script>' },
      'all',
      'https://gieschat.azurewebsites.net',
    );
    const html = renderUpdate(payload);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Faculty</span>');
    expect(html).toContain('alt="Before and after"');
  });
});

describe('greeting', () => {
  it('greets each person by first name, and says "there" when the account has no name', () => {
    expect(greetingName('Maria Chen')).toBe('Maria');
    expect(greetingName('  Sam  Ortiz ')).toBe('Sam');
    expect(greetingName('')).toBeNull();
    expect(greetingName(undefined)).toBeNull();

    const payload = buildPayload(update, 'all', 'https://gieschat.azurewebsites.net');
    expect(renderUpdate({ ...payload, firstName: 'Maria' })).toContain('Hi Maria,');
    const unnamed = renderUpdate(payload);
    expect(unnamed).toContain('Hi there,');
    expect(unnamed).toContain("This is What's new in GiesChat");
  });
});

describe('assertSendable', () => {
  it('refuses an update already sent or skipped, an unknown audience, an empty one, and a wrong head count', () => {
    const sent = {
      ...update,
      sent: { at: '2026-10-25T15:00:00.000Z', count: 11, audience: 'faculty' },
    };
    expect(() => assertSendable(sent, { audience: 'faculty', confirm: 11, count: 11 })).toThrow(
      /already went to 11/,
    );
    const skipped = { ...update, skipped: 'Folded into 2026-11.' };
    expect(() => assertSendable(skipped, { audience: 'all', confirm: 31, count: 31 })).toThrow(
      /skipped: Folded into 2026-11/,
    );
    expect(() => assertSendable(update, { audience: 'students', confirm: 3, count: 3 })).toThrow(
      /--audience/,
    );
    expect(() => assertSendable(update, { audience: 'faculty', confirm: 0, count: 0 })).toThrow(
      /no one/,
    );
    expect(() => assertSendable(update, { audience: 'all', confirm: 30, count: 31 })).toThrow(
      /does not match the 31/,
    );
    expect(() => assertSendable(update, { audience: 'all', confirm: 31, count: 31 })).not.toThrow();
  });

  it('lets a faculty send widen to everyone, once', () => {
    const faculty = {
      ...update,
      sent: { at: '2026-10-25T15:00:00.000Z', count: 11, audience: 'faculty' },
    };
    expect(() =>
      assertSendable(faculty, { audience: 'all', confirm: 31, count: 31 }),
    ).not.toThrow();
    const everyone = { ...faculty, sent: { ...faculty.sent, audience: 'all', count: 31 } };
    expect(() => assertSendable(everyone, { audience: 'all', confirm: 31, count: 31 })).toThrow(
      /already went to 31/,
    );
  });
});

describe('five changes per email', () => {
  const base = 'https://gieschat.azurewebsites.net';
  const changes = (count) =>
    Array.from({ length: count }, (_, i) => ({ title: `Change ${i + 1}`, body: `Body ${i + 1}` }));
  const nine = { ...update, post: 'blog/2026-10.html', changes: changes(9) };

  it('shows the first five and links the post that lists all of them', () => {
    const payload = buildPayload(nine, 'faculty', base);
    expect(payload.changes.map((change) => change.title)).toEqual(
      changes(5).map((change) => change.title),
    );
    expect(payload.changes.map((change) => change.wide)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(payload.more).toEqual({
      text: 'Plus 4 more changes.',
      link: 'See all 9 in Announcements',
      url: `${base}/docs/blog/2026-10.html`,
    });
    const html = renderUpdate(payload);
    expect(html).toContain('Plus 4 more changes.');
    expect(html).toContain('See all 9 in Announcements');
    expect(html).not.toContain('Change 6');
  });

  it('says "change" for one more, falls back to Announcements, and adds nothing at five', () => {
    const six = buildPayload({ ...update, changes: changes(6) }, 'all', base);
    expect(six.more).toEqual({
      text: 'Plus 1 more change.',
      link: 'See all 6 in Announcements',
      url: `${base}/docs/blog/product.html`,
    });
    const five = buildPayload({ ...update, changes: changes(5) }, 'all', base);
    expect(five.more).toBeNull();
    expect(renderUpdate(five)).not.toContain('in Announcements');
  });

  it('attaches pictures only for the changes it shows', () => {
    const image = { src: 'updates/2026-11/websites.png', alt: 'Saved websites', width: 600 };
    const hiddenPicture = changes(7).map((change, i) => (i === 6 ? { ...change, image } : change));
    expect(inlineImages({ ...update, clip: undefined, changes: hiddenPicture })).toEqual([]);
    const payload = buildPayload({ ...update, changes: hiddenPicture }, 'all', base);
    expect(payload.changes.map((change) => change.wide)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('refuses more than five changes without a post, and any TODO left in', () => {
    const counts = { audience: 'faculty', confirm: 6, count: 6 };
    expect(() => assertSendable({ ...update, changes: changes(6) }, counts)).toThrow(
      /has 6 changes and the email shows 5/,
    );
    expect(() => assertSendable(nine, counts)).not.toThrow();
    expect(() => assertSendable({ ...update, headline: 'TODO' }, counts)).toThrow(/TODO/);
  });

  it('lets --retry-failed past a finished send', () => {
    const sent = {
      ...update,
      sent: { at: '2026-12-20T15:00:00.000Z', count: 5, audience: 'faculty' },
    };
    const counts = { audience: 'faculty', confirm: 6, count: 6 };
    expect(() => assertSendable(sent, counts)).toThrow(/--retry-failed/);
    expect(() => assertSendable(sent, { ...counts, retry: true })).not.toThrow();
  });
});

describe('deliver', () => {
  const quiet = { gap: 0, log: () => {} };

  it('leaves people passed as already sent out of a retry', async () => {
    const id = 'deliver-retry-skip';
    const options = { audience: 'faculty', ...quiet };
    const down = jest.fn().mockRejectedValue(new Error('write EPIPE'));
    const { failed } = await deliver(models, { ...update, id }, { ...options, send: down });
    expect(failed.length).toBeGreaterThan(1);

    const send = jest.fn();
    await deliver(
      models,
      { ...update, id },
      { ...options, send, retry: true, already: [failed[0]] },
    );
    expect(send.mock.calls.map(([person]) => person.email)).toEqual(failed.slice(1));
  });

  it('logs each person, resumes past the sent, retries only the failures, and clears the announced items', async () => {
    const { PendingUpdate, UpdateSend } = models;
    const [grok, icons] = await PendingUpdate.create([
      { title: 'Grok 4.7', body: 'A new model.', commit: '4c95418b2' },
      { title: 'Pick an icon', body: 'Four drawn icons.', commit: '4518073ae' },
      { title: 'Shipped after the draft', body: 'Waits for the next email.' },
    ]);
    const queued = {
      ...update,
      id: 'deliver-1',
      pendingIds: [String(grok._id), String(icons._id)],
    };

    const throttled = jest.fn(async (person) => {
      if (person.email === 'apark@illinois.edu') {
        throw new Error('429 throttled');
      }
    });
    const first = await deliver(models, queued, { audience: 'faculty', send: throttled, ...quiet });
    expect(throttled).toHaveBeenCalledTimes(6);
    expect(first).toMatchObject({ count: 5, total: 6, failed: ['apark@illinois.edu'], removed: 2 });
    expect(await PendingUpdate.find().lean()).toEqual([
      expect.objectContaining({ title: 'Shipped after the draft' }),
    ]);
    const failedRow = await UpdateSend.findOne({ updateId: 'deliver-1', status: 'failed' }).lean();
    expect(failedRow).toMatchObject({ email: 'apark@illinois.edu', error: '429 throttled' });

    const resumed = jest.fn(async () => {});
    await deliver(models, queued, { audience: 'faculty', send: resumed, retry: true, ...quiet });
    expect(resumed.mock.calls.map(([person]) => person.email)).toEqual(['apark@illinois.edu']);
    const fixed = await UpdateSend.findOne({
      updateId: 'deliver-1',
      email: 'apark@illinois.edu',
    }).lean();
    expect(fixed.status).toBe('sent');
    expect(fixed.error).toBeUndefined();

    const again = jest.fn(async () => {});
    const rerun = await deliver(models, queued, { audience: 'faculty', send: again, ...quiet });
    expect(again).not.toHaveBeenCalled();
    expect(rerun).toMatchObject({ count: 6, failed: [] });
    expect(await UpdateSend.countDocuments({ updateId: 'deliver-1' })).toBe(6);
  });

  it('counts --already-sent people as sent without mailing them', async () => {
    const send = jest.fn(async () => {});
    const result = await deliver(
      models,
      { ...update, id: 'deliver-2' },
      {
        audience: 'faculty',
        already: ['MCHEN@illinois.edu', 'jlee@illinois.edu'],
        send,
        ...quiet,
      },
    );
    expect(send.mock.calls.map(([person]) => person.email).sort()).toEqual([
      'admin@illinois.edu',
      'apark@illinois.edu',
      'mnguyen@illinois.edu',
      'sortiz2@illinois.edu',
    ]);
    expect(result).toMatchObject({ count: 6, removed: 0 });
  });

  it('mails dashboard users first, ticks who got it, and keeps ticks when the list updates', async () => {
    const { MailingMember, User } = models;
    await MailingMember.deleteMany({});
    const send = jest.fn(async (person) => {
      if (person.email === 'jlee@illinois.edu') {
        throw new Error('429 throttled');
      }
    });
    await deliver(models, { ...update, id: 'deliver-3' }, { audience: 'all', send, ...quiet });
    const order = send.mock.calls.map(([person]) => person.email);
    expect(order).toHaveLength(7);
    expect(order[6]).toBe('rkim@illinois.edu');

    const newcomer = await User.create({
      email: 'new1@illinois.edu',
      name: 'New Person',
      provider: 'openid',
      role: 'USER',
    });
    const mailing = createMailingMethods(mongoose);
    expect(await mailing.syncMailingList()).toEqual({ added: 1, total: 8 });
    const unticked = await MailingMember.find({ lastUpdate: { $exists: false } }).lean();
    expect(unticked.map((row) => row.email).sort()).toEqual([
      'jlee@illinois.edu',
      'new1@illinois.edu',
    ]);
    const ray = await MailingMember.findOne({ email: 'rkim@illinois.edu' }).lean();
    expect(ray).toMatchObject({ dashboard: false, lastUpdate: { id: 'deliver-3' } });

    await User.deleteOne({ _id: newcomer._id });
    expect(await mailing.syncMailingList()).toEqual({ added: 0, total: 7 });
    expect(await MailingMember.countDocuments()).toBe(7);
  });
});
