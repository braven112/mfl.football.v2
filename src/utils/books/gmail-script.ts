/**
 * The script a commissioner pastes into their own Google account. It can only
 * read, and it passes on just the sender, subject and preview line of payment
 * emails. Everything else is decided here, so a format can be fixed without
 * anyone pasting it again.
 */
export const GMAIL_MANIFEST = `{
  "timeZone": "America/Los_Angeles",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "dependencies": {
    "enabledAdvancedServices": [
      { "userSymbol": "Gmail", "serviceId": "gmail", "version": "v1" }
    ]
  },
  "oauthScopes": [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp"
  ]
}`;

export const gmailScript = (endpoint: string, key: string) => `// Tells your league books when a payment arrives. It can read your email but never change or send any.
const BOOKS = ${JSON.stringify(endpoint)};
const KEY = ${JSON.stringify(key)};
const SEARCH = 'newer_than:14d (from:venmo.com OR from:paypal.com OR from:square.com OR from:cash.app OR zelle)';

// Run this once.
function start() {
  ScriptApp.getProjectTriggers().forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('check').timeBased().everyMinutes(15).create();
  check();
}

function check() {
  const found = Gmail.Users.Messages.list('me', { q: SEARCH, maxResults: 50 }).messages || [];
  const messages = found.map(({ id }) => {
    const mail = Gmail.Users.Messages.get('me', id, { format: 'metadata', metadataHeaders: ['From', 'Subject', 'Authentication-Results'] });
    const header = (name) => (mail.payload.headers.find((h) => h.name.toLowerCase() === name) || {}).value || '';
    return {
      id,
      from: header('from'),
      subject: header('subject'),
      auth: header('authentication-results'),
      snippet: mail.snippet || '',
      at: new Date(Number(mail.internalDate)).toISOString(),
    };
  });
  const reply = UrlFetchApp.fetch(BOOKS, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ key: KEY, messages }),
  });
  console.log(reply.getContentText());
}
`;
