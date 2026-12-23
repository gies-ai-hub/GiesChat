const fs = require('fs');
const path = require('path');

const UPDATES = path.resolve(__dirname, 'updates');

const USAGE = `Usage:
  npm run update-items -- add --title "<title>" --body "<text>" [--faculty] [--commit <sha>]
  npm run update-items -- list
  npm run update-items -- remove <item id>
  npm run update-items -- sends <update id>     who an update reached, and who it failed for
  npm run update-items -- members               the mailing list: who is new, and who has had no update yet
  npm run update-items -- draft <update id>     e.g. 2027-01-14: writes config/updates/<id>.json from every waiting item`;

function parseArgs(argv) {
  const args = {
    command: argv[0],
    target: null,
    title: '',
    body: '',
    faculty: false,
    commit: null,
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--title') {
      args.title = (argv[++i] ?? '').trim();
    } else if (arg === '--body') {
      args.body = (argv[++i] ?? '').trim();
    } else if (arg === '--commit') {
      args.commit = argv[++i] ?? null;
    } else if (arg === '--faculty') {
      args.faculty = true;
    } else if (!arg.startsWith('--')) {
      args.target = arg;
    }
  }
  return args;
}

/** "2027-01-14" reads "January 14, 2027"; any other id leaves the edition for the writer. */
function editionFor(id) {
  const date = new Date(`${id}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(id) || Number.isNaN(date.getTime())) {
    return 'TODO';
  }
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The update file for the waiting items, oldest first. Every TODO must be written before
 * send-update will send it, and `pendingIds` is what the real send deletes afterwards.
 */
function draftUpdate(id, items) {
  const commits = items.map((item) => item.commit).filter(Boolean);
  return {
    id,
    edition: editionFor(id),
    commits: commits.length > 0 ? `${commits[0]}..${commits[commits.length - 1]}` : 'TODO',
    subject: "What's new in GiesChat: TODO",
    preheader: 'TODO',
    headline: 'TODO',
    intro: { faculty: 'TODO', all: 'TODO' },
    post: `blog/${id}.html`,
    changes: items.map((item) => ({
      title: item.title,
      body: item.body,
      ...(item.faculty ? { faculty: true } : {}),
    })),
    pendingIds: items.map((item) => String(item._id)),
  };
}

async function run(models, args, log = console.log) {
  const { PendingUpdate } = models;
  if (args.command === 'add') {
    if (!args.title || !args.body) {
      throw new Error('add needs --title and --body');
    }
    const item = await PendingUpdate.create({
      title: args.title,
      body: args.body,
      faculty: args.faculty,
      ...(args.commit ? { commit: args.commit } : {}),
    });
    log(`Queued ${item._id}: ${item.title}`);
    return;
  }
  if (args.command === 'list') {
    const items = await PendingUpdate.find().sort({ createdAt: 1 }).lean();
    log(items.length === 0 ? 'Nothing is waiting.' : `${items.length} waiting, oldest first:`);
    for (const item of items) {
      const when = item.createdAt.toISOString().slice(0, 10);
      const tags = [item.faculty && 'faculty', item.commit].filter(Boolean).join(', ');
      log(`  ${item._id}  ${when}  ${item.title}${tags ? `  (${tags})` : ''}`);
    }
    return;
  }
  if (args.command === 'remove') {
    const { deletedCount } = await PendingUpdate.deleteOne({ _id: args.target });
    log(deletedCount === 1 ? `Removed ${args.target}.` : `No waiting item ${args.target}.`);
    return;
  }
  if (args.command === 'sends') {
    const rows = await models.UpdateSend.find({ updateId: args.target }).sort({ sentAt: 1 }).lean();
    const failed = rows.filter((row) => row.status === 'failed');
    log(`${args.target}: ${rows.length - failed.length} sent, ${failed.length} failed`);
    for (const row of failed) {
      log(`  ${row.email}  ${row.sentAt.toISOString()}  ${row.error ?? ''}`);
    }
    return;
  }
  if (args.command === 'members') {
    const rows = await models.MailingMember.find().sort({ dashboard: -1, joinedAt: 1 }).lean();
    if (rows.length === 0) {
      log('The mailing list is empty; the server fills it within an hour of starting.');
      return;
    }
    const day = (date) => date?.toISOString().slice(0, 10) ?? 'unknown';
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const joined = rows.filter((row) => row.joinedAt?.getTime() >= weekAgo).length;
    const waiting = rows.filter((row) => !row.lastUpdate).length;
    const dashboard = rows.filter((row) => row.dashboard).length;
    log(
      `${rows.length} members (${dashboard} on the dashboard), ${joined} joined in the last 7 days, ${waiting} with no update yet. List updated ${day(rows[0].syncedAt)}.`,
    );
    for (const row of rows) {
      const got = row.lastUpdate ? `got ${row.lastUpdate.id}` : 'no update yet';
      log(
        `  ${row.email}  joined ${day(row.joinedAt)}  ${row.dashboard ? 'dashboard, ' : ''}${got}`,
      );
    }
    return;
  }
  if (args.command === 'draft') {
    if (!args.target) {
      throw new Error('draft needs the update id, e.g. 2027-01-14');
    }
    const file = path.join(UPDATES, `${args.target}.json`);
    if (fs.existsSync(file)) {
      throw new Error(`${file} already exists`);
    }
    const items = await PendingUpdate.find().sort({ createdAt: 1 }).lean();
    if (items.length === 0) {
      throw new Error('nothing is waiting to be announced');
    }
    fs.writeFileSync(file, `${JSON.stringify(draftUpdate(args.target, items), null, 2)}\n`);
    log(`Wrote ${file} with ${items.length} changes. Fill in every TODO before sending.`);
    return;
  }
  log(USAGE);
}

module.exports = { parseArgs, draftUpdate, editionFor, run };

if (require.main === module) {
  /** Values already in the environment (production's) win over .env. */
  require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
  const mongoose = require('mongoose');
  const models = require('@librechat/data-schemas').createModels(mongoose);
  const connect = require('./connect');
  connect()
    .then(() => run(models, parseArgs(process.argv.slice(2))))
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(`update-items: ${error.message}`);
      process.exit(1);
    });
}
