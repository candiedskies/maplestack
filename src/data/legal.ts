export const CONTACT_EMAIL = 'contact@maplestack.example';

export type LegalDocumentKind = 'privacy' | 'terms';

export interface LegalSection {
  id: string;
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface LegalDocument {
  path: string;
  eyebrow: string;
  title: string;
  shortTitle: string;
  metaDescription: string;
  intro: string;
  updated: string;
  contactNote: string;
  sections: LegalSection[];
}

export const LEGAL_DOCUMENTS: Record<LegalDocumentKind, LegalDocument> = {
  privacy: {
    path: '/privacy',
    eyebrow: 'Privacy policy',
    title: 'Your data, in plain words.',
    shortTitle: 'privacy policy',
    metaDescription:
      'How MapleStack handles email addresses, cookies, saved items, launch progress, submissions, logs and account deletion.',
    intro:
      'This policy explains what MapleStack stores, why it stores it and how you can remove it. MapleStack is a fan-made index. It shows no ads and uses no third-party analytics or advertising trackers.',
    updated: 'December 19, 2026',
    contactNote:
      'Questions about this policy or your data? Email us and we will help.',
    sections: [
      {
        id: 'account-data',
        heading: 'Account and email data',
        paragraphs: [
          'You need a confirmed email address to sign in. We store your email address, an Argon2 hash of your password (never the password itself), your confirmation status and the time the account was created.',
          'Confirmation and password reset emails go through Resend. Each one-time link token is stored only as a hash. The email outbox keeps the recipient address and token until the message is sent or the link expires. In development, the mailer prints messages to the server log instead of sending them.',
        ],
      },
      {
        id: 'cookies',
        heading: 'Session and voter cookies',
        paragraphs: [
          'MapleStack sets two first-party cookies. Both are HttpOnly and SameSite=Lax, and both are Secure over HTTPS in production. Browser scripts cannot read them.',
        ],
        bullets: [
          'Session cookie (maplestack_session, or __Host-maplestack_session in production): keeps you signed in for up to 14 days. Signing out, changing your password or deleting your account clears it.',
          'Voter cookie (maplestack_voter, or __Host-maplestack_voter in production): a signed random ID kept for up to 400 days. It enforces one vote per server per 24 hours and prevents repeat view counts. It is not linked to your account. It stays in your browser until it expires or you clear it.',
          'Your theme choice and cached GitHub stats live in browser local storage, not in cookies.',
        ],
      },
      {
        id: 'saved-items',
        heading: 'Saved items, launch progress and suggestions',
        paragraphs: [
          'For signed-in accounts, saved projects and resources, launch path progress and your project and resource suggestions are stored in the MapleStack database with your user ID.',
          'For guests, saved items and launch progress stay in this browser under maplestack.saved.v1 and maplestack.launchPath.v1. When you sign in or confirm an account, these guest values are merged into your account. The guest keys are cleared only after the merge succeeds.',
          'Suggestions store the suggested target, summary, optional notes, status, sent and review dates, reviewer ID and staff note. Staff can see the email address on a suggestion so they can review it. Only you and staff can see your suggestions.',
        ],
      },
      {
        id: 'listings',
        heading: 'Server listings and public content',
        paragraphs: [
          'A server listing is public. It shows the server name, website, version, era, rates, description, tags, online note, votes, listing year and any custom-listing mark. Your account email is not shown on public pages.',
          'Owner analytics count views, visits through MapleStack redirect links, votes and click rate per day in UTC. Owners see analytics only for their own listings. Staff can see hidden listings so they can restore or remove them.',
        ],
      },
      {
        id: 'counting-logs',
        heading: 'Counting, logs and abuse prevention',
        paragraphs: [
          'MapleStack has no advertising trackers or third-party analytics. The optional Sync GitHub button asks the GitHub API for public repository stats directly from your browser. It does not send your account data. The result is cached in this browser under maplestack.repoStats.v1.',
          'Server request logs record the method, path without query string, status, duration and a random request ID. Error logs include a stack trace. Tokens, passwords, request bodies and email bodies are never logged.',
          'Rate limits use HMAC-hashed IP addresses and email fingerprints in memory. They reset when the server restarts. Raw vote and view-deduplication rows are pruned to a 48-hour window; cumulative vote totals and daily stats remain.',
        ],
      },
      {
        id: 'deletion',
        heading: 'Retention and account deletion',
        paragraphs: [
          'You can delete your account in Account settings with your password. Deletion removes your email address, password hash, sessions, one-time tokens, saved items, launch progress, suggestions and server listings you added, with their votes and stats. Seed servers stay on the list. A staff note written by you on another person\'s suggestion can stay without your account link.',
          'The voter cookie is not linked to your account, so account deletion does not clear it. Clear cookies in your browser if you want to reset it.',
          'Database backups can keep deleted account data until they expire under the backup retention schedule. Backups contain email addresses and password hashes, so keep them private.',
          'You can clear local-storage keys at any time in your browser settings.',
        ],
      },
      {
        id: 'choices',
        heading: 'Your choices and contact',
        paragraphs: [
          'You can view and change saved items, progress and listings in Account, and delete your account in Account settings. For other questions or requests about your data, email contact@maplestack.example. We reply to the address you write from.',
        ],
      },
      {
        id: 'changes',
        heading: 'Changes to this policy',
        paragraphs: [
          'This policy may change as MapleStack changes. The date at the top shows the latest update. Important changes will be noted on this page.',
        ],
      },
    ],
  },
  terms: {
    path: '/terms',
    eyebrow: 'Terms of use',
    title: 'Fair rules for a shared map.',
    shortTitle: 'terms of use',
    metaDescription:
      'The rules for using MapleStack, adding server listings, sending project or resource suggestions and account moderation.',
    intro:
      'These terms cover use of MapleStack, server listings, submitted suggestions and account moderation. By using the site or creating an account, you accept these terms.',
    updated: 'December 19, 2026',
    contactNote:
      'Report abuse, illegal content or a rule break. Include links and details so we can review it.',
    sections: [
      {
        id: 'about',
        heading: 'About MapleStack',
        paragraphs: [
          'MapleStack is an independent fan index of open MapleStory projects, tools, guides and private servers. It links to public source code, documentation and websites. It hosts no game files, clients, WZ archives or extracted game assets.',
          'MapleStory and its assets belong to Nexon. MapleStack is not affiliated with or endorsed by Nexon.',
          'Links to third-party projects, resources and servers are provided for information. Their own licenses, terms and privacy policies apply. We do not control them and are not responsible for their content, security or availability.',
        ],
      },
      {
        id: 'accounts',
        heading: 'Accounts',
        paragraphs: [
          'You need a confirmed email address to sign in. Use an address you control and keep your password private.',
          'You are responsible for activity under your account. Sign out on shared devices. Tell us at contact@maplestack.example if you think someone else can access your account.',
          'Do not create accounts to spam, manipulate votes or bypass limits.',
        ],
      },
      {
        id: 'listings',
        heading: 'Server listings',
        paragraphs: [
          'You may add a private server listing if you own or manage the server and it is open to the public. Enter accurate details and keep them up to date. New listings go live at once and are reviewed after reports or during routine moderation.',
          'When you add or edit a listing, you confirm that the server, website and description are lawful and follow these rules:',
        ],
        bullets: [
          'No malware, phishing, scams, fraud or attempts to steal accounts or payment data.',
          'No illegal content, pirated game files, leaked clients, stolen assets or links that offer them.',
          'No impersonation of another server, person, project or Nexon.',
          'No hate, harassment, threats or sexual content involving minors.',
          'No vote bots, automated voting, fake traffic, redirect tricks or duplicate listings made to crowd the ranking.',
          'No misleading names, rates, descriptions or website links.',
        ],
      },
      {
        id: 'submissions',
        heading: 'Project and resource suggestions',
        paragraphs: [
          'Signed-in users can suggest a project or resource. Submit only real, relevant, public items. Write an accurate summary and respect the project\'s or resource\'s license and terms.',
          'Do not submit spam, duplicates, items already in the catalog, broken or malicious links, or unlawful content. Each account can have at most 10 pending suggestions, and submissions are rate limited.',
          'Staff review suggestions and can approve or reject them with a note. A staff note is visible to you. Approval means the entry may be added in the next site update. It is not a guarantee of inclusion or a promise of a review time.',
        ],
      },
      {
        id: 'votes-analytics',
        heading: 'Votes, views and analytics',
        paragraphs: [
          'Votes are limited to one per visitor per server every 24 hours, with extra limits per network address and server. Views count unique visitors per server each UTC day. Automated or manipulated votes and views are not allowed.',
          'Analytics on the Account page are estimates for owners. They can be affected by caching, privacy tools and bot traffic. They are not a guarantee of traffic or revenue.',
        ],
      },
      {
        id: 'moderation',
        heading: 'Moderation and enforcement',
        paragraphs: [
          'Staff can hide or restore any listing, delete owner-added listings, and approve or reject suggestions. Seed listings are staff-managed and cannot be claimed, edited or deleted by users.',
          'We can hide, remove or reject content that breaks these rules or the law, with or without notice. Serious or repeated abuse may lead to further action, including reports to hosting providers or authorities.',
          'If your listing was hidden or removed and you believe it was a mistake, email contact@maplestack.example with the listing link and details.',
        ],
      },
      {
        id: 'content',
        heading: 'Your content',
        paragraphs: [
          'You keep ownership of the text and details you submit. By posting a listing or suggestion, you give MapleStack a non-exclusive, worldwide, royalty-free permission to display, link to, format and promote that content on the site.',
          'You confirm that you have the rights to share the content and that it does not infringe anyone else\'s rights. You remain responsible for it.',
        ],
      },
      {
        id: 'liability',
        heading: 'Disclaimers and limitation',
        paragraphs: [
          'MapleStack is provided as-is for community and informational use. We work to keep the site accurate and available, but we do not promise uninterrupted access, error-free operation or that every listing, link or suggestion is correct or safe.',
          'To the extent the law allows, MapleStack and its maintainers are not liable for indirect or consequential loss, lost data, or harm from third-party sites, servers, projects or resources linked from the site. Nothing here limits rights that cannot be limited by law.',
        ],
      },
      {
        id: 'reports',
        heading: 'Copyright and abuse reports',
        paragraphs: [
          'To report content that breaks these rules, infringes a copyright or another right, or puts users at risk, email contact@maplestack.example. Include the page URL, what is wrong and enough detail to help us find it. We may hide or remove content while we review a report.',
        ],
      },
      {
        id: 'changes',
        heading: 'Changes to these terms',
        paragraphs: [
          'These terms may change as MapleStack changes. The date at the top shows the latest update. If you keep using the site after a change, the new terms apply.',
        ],
      },
    ],
  },
};
