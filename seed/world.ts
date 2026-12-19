/**
 * The seed catalogue: who exists in the demo marketplace.
 *
 * Pure data, no `ctx`. Edit this file to change wording, names or copy; the
 * builders in `convex/models/seed/` decide what happens to it.
 */

/** The company the demo company account signs in as. */
export const HOST_COMPANY = {
  name: "Generate",
  domain: "generatenu.com",
  website: "https://generatenu.com/",
  industry: "Product studio",
  description:
    "Northeastern's student-led product studio. We build and ship software for startups, " +
    "non-profits and research groups, and we hire creators to show the work.",
} as const;

export type CompanySpec = {
  name: string;
  /** Where the asset fetcher looks for the logo and banner. */
  domain: string;
  industry: string;
  description: string;
};

/**
 * Companies posting briefs alongside Generate. Real brands first, because the
 * marketplace has to look like somewhere a creator would want to work; the
 * invented ones give the feed, search and the operator rankings enough depth
 * that no list looks half-filled.
 */
export const BRAND_COMPANIES: readonly CompanySpec[] = [
  {
    name: "Datadog",
    domain: "datadoghq.com",
    industry: "Observability",
    description:
      "Monitoring and security for cloud applications. Metrics, traces and logs in one place, " +
      "for teams who would rather find the problem than go looking for it.",
  },
  {
    name: "Cloudflare",
    domain: "cloudflare.com",
    industry: "Edge infrastructure",
    description:
      "The connectivity cloud. CDN, DNS, Workers and zero-trust networking for anyone who " +
      "ships something people have to reach quickly.",
  },
  {
    name: "Stripe",
    domain: "stripe.com",
    industry: "Payments infrastructure",
    description:
      "Payments, billing and financial tooling for internet businesses. Built API-first, " +
      "documented well enough that people write about the docs.",
  },
  {
    name: "HubSpot",
    domain: "hubspot.com",
    industry: "Customer platform",
    description:
      "CRM, marketing and service tools for growing companies, with an API and app ecosystem " +
      "that developers build on top of.",
  },
  {
    name: "Klaviyo",
    domain: "klaviyo.com",
    industry: "Marketing automation",
    description:
      "Email, SMS and customer data for consumer brands. A platform teams extend with their " +
      "own integrations as often as they use it out of the box.",
  },
  {
    name: "Ramp",
    domain: "ramp.com",
    industry: "Finance automation",
    description:
      "Corporate cards, expenses and accounting automation. Finance tooling that engineers " +
      "end up recommending to their finance team.",
  },
  {
    name: "Toast",
    domain: "toasttab.com",
    industry: "Restaurant technology",
    description:
      "Point of sale, payments and operations for restaurants, with a developer platform for " +
      "integrations and in-house tooling.",
  },
  {
    name: "Chewy",
    domain: "chewy.com",
    industry: "E-commerce",
    description:
      "Pet retail at scale. A large engineering organisation behind the ordering, logistics " +
      "and pharmacy systems that keep it running.",
  },
  {
    name: "Wayfair",
    domain: "wayfair.com",
    industry: "E-commerce",
    description:
      "Home goods retail, built on search, recommendations and supply-chain systems that are " +
      "a genuine engineering problem.",
  },
  {
    name: "Priceline",
    domain: "priceline.com",
    industry: "Travel technology",
    description:
      "Flights, hotels and rental cars, powered by pricing and availability systems that have " +
      "to answer in milliseconds.",
  },
  {
    name: "Microsoft",
    domain: "microsoft.com",
    industry: "Cloud and developer tools",
    description:
      "Azure, GitHub, VS Code and the rest. Developer tooling used by most of the people " +
      "reading this.",
  },
  {
    name: "Amazon Robotics",
    domain: "amazonrobotics.com",
    industry: "Robotics",
    description:
      "Robotics and automation for fulfilment at scale. Perception, planning and fleet " +
      "coordination, running in warehouses rather than simulations.",
  },
  {
    name: "PwC",
    domain: "pwc.com",
    industry: "Professional services",
    description:
      "Audit, tax and consulting, with a technology practice building data and cloud platforms " +
      "for clients who cannot buy them off the shelf.",
  },
  {
    name: "Paramount",
    domain: "paramount.com",
    industry: "Media and streaming",
    description:
      "Film, television and streaming. Playback, recommendations and content delivery for an " +
      "audience that notices every buffer.",
  },
];

/** Invented companies, so no list in the product is ever as short as the brand set. */
export const FILLER_COMPANIES: readonly CompanySpec[] = [
  {
    name: "Quillstack",
    domain: "quillstack.dev",
    industry: "Developer tools",
    description: "Documentation tooling that builds reference pages from your types.",
  },
  {
    name: "Arbor Data",
    domain: "arbordata.io",
    industry: "Data infrastructure",
    description: "Managed Postgres branching for teams who test against real data.",
  },
  {
    name: "Vectorly",
    domain: "vectorly.ai",
    industry: "AI infrastructure",
    description: "Vector search and embeddings, with a query planner you can actually read.",
  },
  {
    name: "Harborline",
    domain: "harborline.sh",
    industry: "Developer tools",
    description: "Deploy previews and environment management for monorepos.",
  },
  {
    name: "Kestrel Compute",
    domain: "kestrelcompute.com",
    industry: "Cloud infrastructure",
    description: "GPU capacity by the minute, without a sales call.",
  },
  {
    name: "Palisade Security",
    domain: "palisadesec.com",
    industry: "Security",
    description: "Secrets scanning and dependency review that runs in the pull request.",
  },
  {
    name: "Tidewell",
    domain: "tidewell.io",
    industry: "Observability",
    description: "Structured logging with retention you choose per field.",
  },
  {
    name: "Monobase",
    domain: "monobase.dev",
    industry: "Developer tools",
    description: "A build cache for monorepos that does not need its own cluster.",
  },
  {
    name: "Riverbend AI",
    domain: "riverbend.ai",
    industry: "AI tooling",
    description: "Evaluation harnesses for teams shipping language-model features.",
  },
  {
    name: "Sableworks",
    domain: "sableworks.com",
    industry: "Design systems",
    description: "Component libraries generated from your design tokens.",
  },
];

export const ALL_COMPANIES: readonly CompanySpec[] = [...BRAND_COMPANIES, ...FILLER_COMPANIES];

export type CreatorSpec = {
  firstName: string;
  lastName: string;
  handle: string;
  followerRange:
    | "under-1k"
    | "1k-5k"
    | "5k-10k"
    | "10k-50k"
    | "50k-100k"
    | "100k-500k"
    | "500k-plus";
  niches: readonly string[];
  skills: readonly string[];
  languages: readonly string[];
  /** Real links, where there is a real person behind the persona. */
  githubLink?: string;
  linkedinLink?: string;
};

/** The creator the demo creator account signs in as. */
export const HOST_CREATOR = {
  firstName: "Elijah",
  lastName: "Muraoka",
  handle: "elijahbuilds",
  followerRange: "50k-100k",
  niches: ["developer-tools", "artificial-intelligence", "web-development"],
  skills: ["typescript", "react", "technical-writing", "ui-design"],
  languages: ["English", "Japanese"],
  githubLink: "https://github.com/elijahmuraoka",
  linkedinLink: "https://www.linkedin.com/in/elijahmuraoka/",
} as const satisfies CreatorSpec;

/**
 * Creators who fill applicant lists, campaign rosters and the users directory.
 * None of them can sign in; they exist so no screen shows a list of one.
 */
export const FILLER_CREATORS: readonly CreatorSpec[] = [
  {
    firstName: "Maya",
    lastName: "Chen",
    handle: "mayaships",
    followerRange: "100k-500k",
    niches: ["developer-tools", "devops"],
    skills: ["go", "kubernetes", "technical-writing", "ui-design", "react"],
    languages: ["English", "Chinese (simplified)"],
  },
  {
    firstName: "Noah",
    lastName: "Rivera",
    handle: "noahwrites",
    followerRange: "10k-50k",
    niches: ["web-development", "design"],
    skills: ["typescript", "react", "figma", "prototyping", "product-management"],
    languages: ["English", "Spanish"],
  },
  {
    firstName: "Priya",
    lastName: "Raman",
    handle: "priyabuilds",
    followerRange: "50k-100k",
    niches: ["artificial-intelligence", "data-engineering"],
    skills: ["python", "pytorch", "technical-writing", "figma", "ux-design"],
    languages: ["English", "Hindi"],
  },
  {
    firstName: "Tomás",
    lastName: "Alvarez",
    handle: "tomasdev",
    followerRange: "5k-10k",
    niches: ["developer-tools", "cybersecurity"],
    skills: ["rust", "cryptography", "technical-writing", "ui-design"],
    languages: ["Spanish", "English"],
  },
  {
    firstName: "Grace",
    lastName: "Okafor",
    handle: "graceonrails",
    followerRange: "10k-50k",
    niches: ["web-development", "developer-tools"],
    skills: ["ruby", "postgresql", "technical-writing", "react", "typescript"],
    languages: ["English"],
  },
  {
    firstName: "Hana",
    lastName: "Suzuki",
    handle: "hanacodes",
    followerRange: "100k-500k",
    niches: ["mobile-development", "design"],
    skills: ["swift", "kotlin", "figma", "prototyping", "product-management"],
    languages: ["Japanese", "English"],
  },
  {
    firstName: "Leo",
    lastName: "Fitzgerald",
    handle: "leoships",
    followerRange: "1k-5k",
    niches: ["devops", "cloud-computing"],
    skills: ["terraform", "aws", "figma", "ux-design"],
    languages: ["English"],
  },
  {
    firstName: "Amira",
    lastName: "Haddad",
    handle: "amirabuilds",
    followerRange: "10k-50k",
    niches: ["artificial-intelligence", "developer-tools"],
    skills: ["python", "typescript", "technical-writing", "ui-design", "react"],
    languages: ["Arabic", "English", "French"],
  },
  {
    firstName: "Daniel",
    lastName: "Park",
    handle: "danielmakes",
    followerRange: "500k-plus",
    niches: ["developer-tools", "web-development"],
    skills: ["typescript", "technical-writing", "prototyping", "product-management", "figma"],
    languages: ["English", "Korean"],
  },
  {
    firstName: "Sofia",
    lastName: "Rossi",
    handle: "sofiastack",
    followerRange: "5k-10k",
    niches: ["data-engineering", "cloud-computing"],
    skills: ["python", "sql", "dbt", "ux-design", "technical-writing"],
    languages: ["Italian", "English"],
  },
  {
    firstName: "Ibrahim",
    lastName: "Diallo",
    handle: "ibrahimdev",
    followerRange: "10k-50k",
    niches: ["cybersecurity", "devops"],
    skills: ["go", "kubernetes", "ui-design", "react"],
    languages: ["French", "English"],
  },
  {
    firstName: "Jasmine",
    lastName: "Wu",
    handle: "jasminebuilds",
    followerRange: "50k-100k",
    niches: ["web-development", "artificial-intelligence"],
    skills: ["typescript", "react", "technical-writing", "prototyping", "product-management"],
    languages: ["English", "Chinese (simplified)"],
  },
  {
    firstName: "Oliver",
    lastName: "Bennett",
    handle: "olivercodes",
    followerRange: "under-1k",
    niches: ["developer-tools"],
    skills: ["rust", "figma", "ux-design"],
    languages: ["English"],
  },
  {
    firstName: "Zara",
    lastName: "Mbeki",
    handle: "zarabuilds",
    followerRange: "10k-50k",
    niches: ["mobile-development", "developer-tools"],
    skills: ["kotlin", "technical-writing", "ui-design", "react"],
    languages: ["English"],
  },
  {
    firstName: "Marcus",
    lastName: "Hale",
    handle: "marcusships",
    followerRange: "1k-5k",
    niches: ["devops", "site-reliability-engineering"],
    skills: ["terraform", "monitoring-observability", "typescript", "prototyping"],
    languages: ["English"],
  },
  {
    firstName: "Yuki",
    lastName: "Tanaka",
    handle: "yukidev",
    followerRange: "100k-500k",
    niches: ["developer-tools", "design"],
    skills: ["typescript", "figma", "prototyping", "product-management", "ux-design"],
    languages: ["Japanese", "English"],
  },
  {
    firstName: "Elena",
    lastName: "Petrova",
    handle: "elenabuilds",
    followerRange: "5k-10k",
    niches: ["data-engineering", "artificial-intelligence"],
    skills: ["python", "sql", "technical-writing", "ui-design"],
    languages: ["Russian", "English"],
  },
  {
    firstName: "Caleb",
    lastName: "Nguyen",
    handle: "calebships",
    followerRange: "10k-50k",
    niches: ["web-development", "cloud-computing"],
    skills: ["typescript", "aws", "technical-writing", "react", "prototyping"],
    languages: ["English", "Vietnamese"],
  },
  {
    firstName: "Nadia",
    lastName: "Kowalski",
    handle: "nadiacodes",
    followerRange: "50k-100k",
    niches: ["cybersecurity", "developer-tools"],
    skills: ["rust", "technical-writing", "product-management", "figma"],
    languages: ["Polish", "English"],
  },
  {
    firstName: "Theo",
    lastName: "Mensah",
    handle: "theobuilds",
    followerRange: "1k-5k",
    niches: ["site-reliability-engineering", "devops"],
    skills: ["go", "monitoring-observability", "ux-design", "technical-writing"],
    languages: ["English"],
  },
  {
    firstName: "Lena",
    lastName: "Hartmann",
    handle: "lenadesigns",
    followerRange: "50k-100k",
    niches: ["design", "web-development"],
    skills: ["ui-design", "react", "figma", "typescript", "prototyping"],
    languages: ["English", "German"],
  },
  {
    firstName: "Oscar",
    lastName: "Mbeki",
    handle: "oscarbuilds",
    followerRange: "10k-50k",
    niches: ["design", "developer-tools"],
    skills: ["ui-design", "technical-writing", "prototyping", "product-management", "figma"],
    languages: ["English"],
  },
  {
    firstName: "Simone",
    lastName: "Fontana",
    handle: "simonemakes",
    followerRange: "100k-500k",
    niches: ["product-management", "developer-tools"],
    skills: ["product-management", "technical-writing", "ux-design", "ui-design"],
    languages: ["English", "Italian"],
  },
  {
    firstName: "Dev",
    lastName: "Narang",
    handle: "devnarang",
    followerRange: "50k-100k",
    niches: ["web-development", "developer-tools"],
    skills: ["typescript", "react", "technical-writing", "prototyping", "product-management"],
    languages: ["English", "Hindi"],
  },
  {
    firstName: "Clara",
    lastName: "Beaumont",
    handle: "clarabuilds",
    followerRange: "10k-50k",
    niches: ["design", "product-management"],
    skills: ["ux-design", "ui-design", "product-management", "figma", "technical-writing"],
    languages: ["French", "English"],
  },
  {
    firstName: "Theo",
    lastName: "Lindqvist",
    handle: "theoships",
    followerRange: "5k-10k",
    niches: ["open-source", "developer-tools"],
    skills: ["typescript", "technical-writing", "ui-design", "react"],
    languages: ["English", "Dutch"],
  },
  {
    firstName: "Amara",
    lastName: "Diallo",
    handle: "amaracodes",
    followerRange: "50k-100k",
    niches: ["open-source", "web-development"],
    skills: ["typescript", "react", "ui-design", "prototyping", "product-management"],
    languages: ["English", "French"],
  },
  {
    firstName: "Ravi",
    lastName: "Subramanian",
    handle: "ravionstage",
    followerRange: "100k-500k",
    niches: ["tech-careers", "developer-tools"],
    skills: ["technical-writing", "product-management", "figma", "ux-design"],
    languages: ["English", "Hindi"],
  },
  {
    firstName: "Juno",
    lastName: "Park",
    handle: "junoprototypes",
    followerRange: "10k-50k",
    niches: ["design", "developer-tools"],
    skills: ["prototyping", "ui-design", "figma", "technical-writing", "react"],
    languages: ["Korean", "English"],
  },
  {
    firstName: "Iris",
    lastName: "Moreau",
    handle: "irisreviews",
    followerRange: "50k-100k",
    niches: ["tech-careers", "web-development"],
    skills: ["technical-writing", "typescript", "prototyping", "product-management"],
    languages: ["French", "English"],
  },
];

/** One brief, as a company writes it. Compensation is in integer cents. */
export type ReviewCriterion = { id: string; description: string };

export type DeliverableSpec = {
  title: string;
  description: string;
  /** Required on an AI-reviewed brief; the model refuses one without them. */
  reviewCriteria?: readonly ReviewCriterion[];
};

export type BriefSpec = {
  title: string;
  description: string;
  contentRequirements: string;
  reviewPolicy: string;
  maxSlots: number;
  fixedFeeCents: number;
  cpmRateCents: number;
  paymentCapCents: number;
  isGated: boolean;
  /** Drafts on this brief get an AI verdict before a human sees them. */
  usesAiReview?: boolean;
  niches: readonly string[];
  skills: readonly string[];
  languages: readonly string[];
  deliverables: readonly DeliverableSpec[];
};

/**
 * Generate's own campaigns, one per status, so the company account shows the
 * whole lifecycle on its first screen rather than a list of open briefs.
 */
export type CampaignSpec = {
  title: string;
  description: string;
  status: "draft" | "open" | "paused" | "closed";
  budgetCents: number;
  briefs: readonly (BriefSpec & { status: "draft" | "open" | "paused" | "closed" })[];
};

const SHORT_FORM = {
  contentRequirements:
    "One video, 45–90 seconds, posted to X. Show the product doing the thing — " +
    "no slideshows of the marketing site. Say what it costs and who it is for.",
  reviewPolicy:
    "We check that the product appears on screen and is used, that the claim about what it " +
    "does is accurate, and that the post is labelled as paid. We do not ask for a script.",
};

const WRITTEN = {
  contentRequirements:
    "A thread of 6–10 posts walking through a real task end to end, with screenshots of your " +
    "own terminal or editor. Code must run.",
  reviewPolicy:
    "We check the code compiles, the steps are in order, and nothing is claimed that the " +
    "product cannot do. Opinions are yours.",
};

/**
 * What the automated reviewer is asked to check. Each one has to be decidable
 * from the draft itself: "is the paid label on screen" can be answered, "is
 * this good" cannot.
 */
const VIDEO_CRITERIA: readonly ReviewCriterion[] = [
  {
    id: "product-in-use",
    description:
      "The product appears on screen and is actually used, not only named or shown as a logo.",
  },
  {
    id: "paid-label",
    description: "The post is labelled as a paid partnership, and the label is legible.",
  },
  {
    id: "claims-accurate",
    description: "Every claim about what the product does is one the product can do today.",
  },
  {
    id: "runs-45-to-90",
    description: "The video runs between 45 and 90 seconds.",
  },
];

const THREAD_CRITERIA: readonly ReviewCriterion[] = [
  {
    id: "own-screenshots",
    description:
      "Screenshots are the creator's own terminal or editor, not stock or marketing images.",
  },
  {
    id: "steps-in-order",
    description: "The steps run in order and a reader could follow them start to finish.",
  },
  {
    id: "paid-label",
    description: "The first post of the thread is labelled as a paid partnership.",
  },
];

/**
 * Generate's campaigns. There are a lot of them on purpose: a company account
 * with four campaigns reads as a prototype, and the screens that matter here —
 * the review queue, the payout page, the analytics — only look like themselves
 * when there is enough work flowing through them.
 */
export const GENERATE_CAMPAIGNS: readonly CampaignSpec[] = [
  {
    title: "Spring studio launch",
    description:
      "Introduce Generate to developers who have never heard of a student product studio. " +
      "We want the work shown, not the logo.",
    status: "open",
    budgetCents: 1_800_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "Build-in-public walkthrough of a Generate project",
        description:
          "Pick any project on our site, build something small with it on camera, and say " +
          "honestly where it got in your way.",
        status: "open",
        maxSlots: 8,
        fixedFeeCents: 40_000,
        cpmRateCents: 250,
        paymentCapCents: 150_000,
        isGated: false,
        niches: ["developer-tools", "web-development"],
        skills: ["typescript", "technical-writing"],
        languages: ["English"],
        deliverables: [
          {
            title: "Launch video",
            description: "The 45–90 second cut, posted to X with the paid label.",
          },
        ],
      },
      {
        ...WRITTEN,
        title: "Thread: shipping a studio project in one semester",
        description:
          "How a team of students scopes, builds and hands off real software in fourteen weeks.",
        status: "open",
        maxSlots: 6,
        fixedFeeCents: 25_000,
        cpmRateCents: 150,
        paymentCapCents: 90_000,
        isGated: true,
        niches: ["developer-tools", "tech-careers"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [
          {
            title: "The thread",
            description: "6–10 posts with your own screenshots, posted as one thread.",
          },
        ],
      },
      {
        ...SHORT_FORM,
        title: "One minute on why studios beat side projects",
        description:
          "Make the case, or argue against it. We would rather have the honest take than the flattering one.",
        status: "open",
        maxSlots: 5,
        fixedFeeCents: 32_000,
        cpmRateCents: 220,
        paymentCapCents: 120_000,
        isGated: true,
        niches: ["developer-tools", "tech-careers"],
        skills: ["technical-writing", "ui-design"],
        languages: ["English"],
        deliverables: [
          {
            title: "The argument",
            description: "Up to 75 seconds, posted to X with the paid label.",
          },
        ],
      },
      {
        ...SHORT_FORM,
        title: "Studio tour, shot on a phone",
        description: "Paused while we move rooms. The brief comes back in February.",
        status: "paused",
        maxSlots: 4,
        fixedFeeCents: 18_000,
        cpmRateCents: 120,
        paymentCapCents: 60_000,
        isGated: false,
        niches: ["developer-tools"],
        skills: ["prototyping"],
        languages: ["English"],
        deliverables: [{ title: "Tour video", description: "45–60 seconds, vertical." }],
      },
    ],
  },
  {
    title: "Developer tooling series",
    description:
      "Six weeks of briefs about the tools our teams actually reach for. Reviewed by the " +
      "automated checker first so creators hear back the same day.",
    status: "open",
    budgetCents: 2_400_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "Your CLI workflow, start to finish",
        description:
          "Open a terminal and do a real task. We want the typos and the second attempt in it.",
        status: "open",
        maxSlots: 10,
        fixedFeeCents: 45_000,
        cpmRateCents: 280,
        paymentCapCents: 180_000,
        isGated: true,
        usesAiReview: true,
        niches: ["developer-tools", "web-development"],
        skills: ["typescript", "technical-writing"],
        languages: ["English"],
        deliverables: [
          {
            title: "Terminal walkthrough",
            description: "45–90 seconds of real terminal work, posted to X with the paid label.",
            reviewCriteria: VIDEO_CRITERIA,
          },
        ],
      },
      {
        ...WRITTEN,
        title: "Thread: the tool you stopped using and why",
        description: "Not a hit piece. What you expected, what happened, what you moved to.",
        status: "open",
        maxSlots: 8,
        fixedFeeCents: 28_000,
        cpmRateCents: 160,
        paymentCapCents: 95_000,
        isGated: true,
        usesAiReview: true,
        niches: ["developer-tools"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [
          {
            title: "The thread",
            description: "6–10 posts, your own screenshots, one thread.",
            reviewCriteria: THREAD_CRITERIA,
          },
        ],
      },
      {
        ...SHORT_FORM,
        title: "Set up a project from nothing in under ten minutes",
        description:
          "Clean machine, empty folder, running app. Cut the waiting but keep the mistakes.",
        status: "open",
        maxSlots: 6,
        fixedFeeCents: 50_000,
        cpmRateCents: 300,
        paymentCapCents: 200_000,
        isGated: true,
        usesAiReview: true,
        niches: ["developer-tools", "web-development"],
        skills: ["typescript", "react"],
        languages: ["English"],
        deliverables: [
          {
            title: "Setup video",
            description: "45–90 seconds, posted to X with the paid label.",
            reviewCriteria: VIDEO_CRITERIA,
          },
        ],
      },
    ],
  },
  {
    title: "Open-source week",
    description:
      "Our teams maintain eleven public repositories. This is the week we ask people to " +
      "open one and tell us what they find.",
    status: "open",
    budgetCents: 1_500_000,
    briefs: [
      {
        ...WRITTEN,
        title: "First contribution to a Generate repository",
        description:
          "Pick an open issue, fix it, and write up what the repository was like to work in.",
        status: "open",
        maxSlots: 12,
        fixedFeeCents: 35_000,
        cpmRateCents: 200,
        paymentCapCents: 130_000,
        isGated: false,
        usesAiReview: true,
        niches: ["developer-tools", "open-source"],
        skills: ["typescript", "technical-writing"],
        languages: ["English"],
        deliverables: [
          {
            title: "Contribution thread",
            description: "The issue, the fix, and what slowed you down.",
            reviewCriteria: THREAD_CRITERIA,
          },
        ],
      },
      {
        ...SHORT_FORM,
        title: "Read our code and say what you would change",
        description: "Ninety seconds of honest review. We will not ask you to soften it.",
        status: "open",
        maxSlots: 6,
        fixedFeeCents: 38_000,
        cpmRateCents: 230,
        paymentCapCents: 140_000,
        isGated: true,
        niches: ["developer-tools", "open-source"],
        skills: ["typescript", "technical-writing"],
        languages: ["English"],
        deliverables: [
          { title: "Code review video", description: "Up to 90 seconds, posted to X." },
        ],
      },
      {
        ...WRITTEN,
        title: "Document something we left undocumented",
        description: "Find the gap, write the page, show us the before and after.",
        status: "open",
        maxSlots: 5,
        fixedFeeCents: 22_000,
        cpmRateCents: 140,
        paymentCapCents: 80_000,
        isGated: false,
        niches: ["developer-tools", "open-source"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [
          { title: "Documentation thread", description: "6–10 posts with the diff in them." },
        ],
      },
    ],
  },
  {
    title: "Co-op recruiting",
    description:
      "Reach students deciding where to spend six months. Gated, because we want to read " +
      "every application before anyone films anything.",
    status: "open",
    budgetCents: 900_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "Why you picked a studio over a big-company internship",
        description: "One take, one opinion, no script.",
        status: "open",
        maxSlots: 6,
        fixedFeeCents: 30_000,
        cpmRateCents: 190,
        paymentCapCents: 100_000,
        isGated: true,
        niches: ["tech-careers", "developer-tools"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "The answer", description: "45–75 seconds, posted to X." }],
      },
      {
        ...WRITTEN,
        title: "Thread: what a co-op interview actually asks",
        description: "Walk through the questions you were asked and what you wish you had said.",
        status: "open",
        maxSlots: 5,
        fixedFeeCents: 24_000,
        cpmRateCents: 150,
        paymentCapCents: 85_000,
        isGated: true,
        niches: ["tech-careers"],
        skills: ["technical-writing", "product-management"],
        languages: ["English"],
        deliverables: [{ title: "Interview thread", description: "8–12 posts." }],
      },
    ],
  },
  {
    title: "Design engineering",
    description:
      "For the people who live between Figma and the component library. Our design system " +
      "work is the most-used thing we ship and the least-talked-about.",
    status: "open",
    budgetCents: 1_100_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "Rebuild one of our components live",
        description: "Pick a component, rebuild it your way, and say which version you would ship.",
        status: "open",
        maxSlots: 7,
        fixedFeeCents: 42_000,
        cpmRateCents: 240,
        paymentCapCents: 160_000,
        isGated: false,
        usesAiReview: true,
        niches: ["developer-tools", "web-development"],
        skills: ["react", "ui-design"],
        languages: ["English"],
        deliverables: [
          {
            title: "Rebuild video",
            description: "45–90 seconds, posted to X with the paid label.",
            reviewCriteria: VIDEO_CRITERIA,
          },
        ],
      },
      {
        ...WRITTEN,
        title: "Thread: tokens that survived contact with a real app",
        description:
          "Which parts of a design system hold up once three teams use it, and which do not.",
        status: "open",
        maxSlots: 5,
        fixedFeeCents: 26_000,
        cpmRateCents: 170,
        paymentCapCents: 95_000,
        isGated: true,
        niches: ["developer-tools", "web-development"],
        skills: ["ui-design", "technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Design system thread", description: "6–10 posts." }],
      },
    ],
  },
  {
    title: "Client work, shown",
    description:
      "Every project we run belongs to someone else. These briefs are about the handoff, " +
      "which is the part nobody films.",
    status: "open",
    budgetCents: 800_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "What handing software to a client looks like",
        description: "The last week of a project, not the first.",
        status: "open",
        maxSlots: 4,
        fixedFeeCents: 36_000,
        cpmRateCents: 210,
        paymentCapCents: 125_000,
        isGated: true,
        niches: ["developer-tools", "tech-careers"],
        skills: ["product-management", "technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Handoff video", description: "60–90 seconds, posted to X." }],
      },
      {
        ...WRITTEN,
        title: "Thread: scoping a project you have never built before",
        description: "Closed — this ran in the autumn cycle and every payout has settled.",
        status: "closed",
        maxSlots: 4,
        fixedFeeCents: 24_000,
        cpmRateCents: 150,
        paymentCapCents: 85_000,
        isGated: false,
        niches: ["developer-tools", "product-management"],
        skills: ["product-management", "technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Scoping thread", description: "6–10 posts." }],
      },
    ],
  },
  {
    title: "Recruiting season",
    description:
      "Reach students deciding where to spend their co-op. Paused while we rewrite the brief " +
      "for the spring cycle.",
    status: "paused",
    budgetCents: 600_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "A day on a Generate team",
        description: "Film one real working session. Standup, a code review, whatever happened.",
        status: "paused",
        maxSlots: 3,
        fixedFeeCents: 30_000,
        cpmRateCents: 200,
        paymentCapCents: 80_000,
        isGated: false,
        niches: ["tech-careers", "developer-tools"],
        skills: ["prototyping", "technical-writing"],
        languages: ["English"],
        deliverables: [
          { title: "Day-in-the-life video", description: "60–90 seconds, posted to X." },
        ],
      },
      {
        ...WRITTEN,
        title: "Thread: the parts of a studio nobody warns you about",
        description: "Paused with the campaign. The brief is fine; the timing was not.",
        status: "paused",
        maxSlots: 4,
        fixedFeeCents: 20_000,
        cpmRateCents: 130,
        paymentCapCents: 70_000,
        isGated: false,
        niches: ["tech-careers"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Honest thread", description: "6–10 posts." }],
      },
    ],
  },
  {
    title: "Fall showcase recap",
    description: "Closed. The recap ran through November and every payout has settled.",
    status: "closed",
    budgetCents: 450_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "Recap the fall showcase in one video",
        description: "What got demoed, what worked, what you would have built differently.",
        status: "closed",
        maxSlots: 5,
        fixedFeeCents: 35_000,
        cpmRateCents: 180,
        paymentCapCents: 100_000,
        isGated: false,
        niches: ["developer-tools", "web-development"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Recap video", description: "Up to 90 seconds, posted to X." }],
      },
      {
        ...WRITTEN,
        title: "Thread: every project that demoed, ranked",
        description: "Closed. Ran alongside the recap video brief.",
        status: "closed",
        maxSlots: 3,
        fixedFeeCents: 18_000,
        cpmRateCents: 120,
        paymentCapCents: 55_000,
        isGated: false,
        niches: ["developer-tools"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Ranking thread", description: "8–12 posts." }],
      },
    ],
  },
  {
    title: "Winter hackathon",
    description: "Closed. Forty-eight hours in January, and the videos outlived the projects.",
    status: "closed",
    budgetCents: 350_000,
    briefs: [
      {
        ...SHORT_FORM,
        title: "Build something in 48 hours and film the last hour",
        description: "Closed. The deadline was the point.",
        status: "closed",
        maxSlots: 6,
        fixedFeeCents: 28_000,
        cpmRateCents: 160,
        paymentCapCents: 90_000,
        isGated: false,
        niches: ["developer-tools", "web-development"],
        skills: ["typescript", "prototyping"],
        languages: ["English"],
        deliverables: [{ title: "Last-hour video", description: "Up to 90 seconds." }],
      },
    ],
  },
  {
    title: "Alumni series",
    description:
      "Draft. Interviews with people who went from a studio team to a first engineering job.",
    status: "draft",
    budgetCents: 300_000,
    briefs: [
      {
        ...WRITTEN,
        title: "Interview an alum about their first six months",
        description: "One alum, one honest conversation, written up as a thread.",
        status: "draft",
        maxSlots: 4,
        fixedFeeCents: 20_000,
        cpmRateCents: 120,
        paymentCapCents: 60_000,
        isGated: true,
        niches: ["tech-careers"],
        skills: ["technical-writing", "product-management"],
        languages: ["English"],
        deliverables: [
          { title: "Interview thread", description: "8–12 posts, quotes checked with the alum." },
        ],
      },
      {
        ...SHORT_FORM,
        title: "Two minutes with someone three years out",
        description: "Draft. Still deciding whether this is a video brief or a written one.",
        status: "draft",
        maxSlots: 3,
        fixedFeeCents: 25_000,
        cpmRateCents: 150,
        paymentCapCents: 75_000,
        isGated: false,
        niches: ["tech-careers"],
        skills: ["technical-writing"],
        languages: ["English"],
        deliverables: [{ title: "Interview video", description: "Up to 90 seconds." }],
      },
    ],
  },
];

/**
 * Briefs the other companies post. Each is written against one industry, and
 * the builder pairs them with companies in that industry so a Datadog brief
 * never reads like a Chewy one.
 */
export const MARKETPLACE_BRIEFS: readonly BriefSpec[] = [
  {
    ...SHORT_FORM,
    title: "Instrument a service you already run",
    description:
      "Add tracing to something of your own and show the first trace that told you something " +
      "you did not know.",
    maxSlots: 8,
    fixedFeeCents: 60_000,
    cpmRateCents: 300,
    paymentCapCents: 250_000,
    isGated: true,
    niches: ["site-reliability-engineering", "devops"],
    skills: ["monitoring-observability", "go"],
    languages: ["English"],
    deliverables: [{ title: "Trace walkthrough", description: "60–90 seconds, posted to X." }],
  },
  {
    ...WRITTEN,
    title: "Ship a side project to the edge in one sitting",
    description: "Start from an empty folder and end with something on a real domain.",
    maxSlots: 10,
    fixedFeeCents: 45_000,
    cpmRateCents: 220,
    paymentCapCents: 200_000,
    isGated: true,
    niches: ["cloud-computing", "web-development"],
    skills: ["typescript", "terraform"],
    languages: ["English"],
    deliverables: [
      { title: "Deployment thread", description: "6–10 posts, with the live URL in the last one." },
    ],
  },
  {
    ...SHORT_FORM,
    title: "Take a payment in under ten minutes",
    description: "From no account to a real test charge, timed, no cuts.",
    maxSlots: 6,
    fixedFeeCents: 55_000,
    cpmRateCents: 280,
    paymentCapCents: 220_000,
    isGated: false,
    niches: ["developer-tools", "web-development"],
    skills: ["typescript", "react"],
    languages: ["English"],
    deliverables: [{ title: "Timed build", description: "One take, with the timer visible." }],
  },
  {
    ...WRITTEN,
    title: "Wire a lifecycle email from your own app's events",
    description: "Pick a real event in your product and build the message it should send.",
    maxSlots: 5,
    fixedFeeCents: 35_000,
    cpmRateCents: 160,
    paymentCapCents: 120_000,
    isGated: false,
    niches: ["automation-scripting", "developer-tools"],
    skills: ["technical-writing", "typescript"],
    languages: ["English"],
    deliverables: [{ title: "Setup thread", description: "6–10 posts with the template shown." }],
  },
  {
    ...SHORT_FORM,
    title: "Close your books on camera",
    description: "Show the part of expense management nobody films: the reconciliation at the end.",
    maxSlots: 4,
    fixedFeeCents: 50_000,
    cpmRateCents: 240,
    paymentCapCents: 180_000,
    isGated: true,
    niches: ["startups", "productivity"],
    skills: ["prototyping", "technical-writing"],
    languages: ["English"],
    deliverables: [{ title: "Reconciliation video", description: "60–90 seconds, posted to X." }],
  },
  {
    ...WRITTEN,
    title: "Rebuild a checkout flow and measure what changed",
    description: "Before and after, with the numbers you actually saw.",
    maxSlots: 6,
    fixedFeeCents: 42_000,
    cpmRateCents: 200,
    paymentCapCents: 160_000,
    isGated: false,
    niches: ["frontend-development", "web-development"],
    skills: ["react", "typescript", "ui-design"],
    languages: ["English"],
    deliverables: [
      { title: "Before-and-after thread", description: "8–12 posts, screenshots of both." },
    ],
  },
  {
    ...SHORT_FORM,
    title: "Put a model behind a feature you already shipped",
    description: "Not a demo app. Something in production, and what it cost you per month.",
    maxSlots: 7,
    fixedFeeCents: 65_000,
    cpmRateCents: 320,
    paymentCapCents: 280_000,
    isGated: true,
    niches: ["artificial-intelligence", "developer-tools"],
    skills: ["python", "typescript"],
    languages: ["English"],
    deliverables: [
      { title: "Feature teardown", description: "60–90 seconds, cost shown on screen." },
    ],
  },
  {
    ...WRITTEN,
    title: "Lock down a repo you are embarrassed by",
    description: "Open one of your own old projects and fix what a scan finds.",
    maxSlots: 5,
    fixedFeeCents: 48_000,
    cpmRateCents: 210,
    paymentCapCents: 170_000,
    isGated: true,
    niches: ["cybersecurity", "developer-tools"],
    skills: ["cryptography", "technical-writing"],
    languages: ["English"],
    deliverables: [{ title: "Hardening thread", description: "6–10 posts, before and after." }],
  },
];

/** What creators write when they apply. Short, specific, never a cover letter. */
export const APPLICATION_NOTES: readonly string[] = [
  "I've shipped three things on this stack in the last month and I can film the real build, not a mock-up.",
  "Happy to do this one unscripted. My audience skews backend, which looks like a fit for the brief.",
  "I already use the product daily, so the honest version is the easy version here.",
  "Can turn this around inside a week. I'll show the parts that annoyed me too, if that's allowed.",
  "My last video on a tool like this did 180k views. Same format would work for you.",
  "I've been meaning to write this one anyway. Being paid for it just means I'll finish it.",
  "Two of my last four videos were on tools in this category, so I know what the comments will ask.",
  "I can film on a clean machine, which is the only way the setup time is honest.",
  "Free next week and this is squarely what my audience shows up for.",
  "I'd want to show the part where it breaks. If that's a problem, say so now and I'll pass.",
  "I maintain a small library in this space, so I can talk about the trade-offs rather than the features.",
  "Short turnaround on my end — I already have the footage from a project I shipped last month.",
];

/** Draft captions and descriptions, written the way a creator writes them. */
export const DRAFT_NOTES: readonly string[] = [
  "First cut. Product shows up at 0:08 and the whole flow runs end to end, no edits.",
  "Rewrote the opening — the old one buried the point. Paid label is in the first frame.",
  "Thread draft attached. Every command in it I ran myself on a clean machine.",
  "Shot this twice. Second take is tighter and the pricing line is clearer.",
  "Trimmed to 68 seconds. The install is sped up but nothing else is cut.",
  "Ten posts, every screenshot mine. The last one links the repository.",
  "Recorded at 2am so the audio is quieter than usual. Captions are burned in.",
  "This is the version with the failure in it. I think it's the better one but tell me.",
];

/** What a reviewer writes when they ask for a change. Specific and fixable. */
export const REVIEW_NOTES: readonly string[] = [
  "Great energy. Two things: the paid label needs to be in frame from the start, and the pricing you quote is last year's.",
  "Love the build. Can you cut the first 10 seconds? The point lands at 0:12 and we lose people before that.",
  "The claim at 0:40 is stronger than what the product does today. Soften it and we're good to post.",
  "Screenshots four and five are from the marketing site rather than your own editor. Swap them and this is done.",
  "The thread is good but the steps are out of order between posts 3 and 5. A reader following along would get stuck.",
  "Nothing wrong with the content — the paid label just isn't legible at phone size. Bigger and we're fine.",
];

/**
 * The note that goes on an automated verdict. Written as the reviewer speaks:
 * it names the criterion it decided on rather than giving an impression.
 */
export const AI_REVIEW_NOTES = {
  approved: [
    "All four checks passed. Product is used from 0:06, the paid label is legible throughout, and the claims match the current documentation.",
    "Checks passed. The walkthrough runs end to end, every screenshot is from your own editor, and the first post carries the label.",
    "Passed. Length is in range, the product is in use rather than named, and nothing is claimed that the docs do not support.",
  ],
  changesRequested: [
    "The paid-partnership label is not legible in the first ten seconds. Everything else passed.",
    "The claim at 0:38 goes beyond what the product does today. The rest of the checks passed.",
    "Two screenshots look like marketing images rather than your own terminal. Replace them and resubmit.",
    "The video runs to 1:48, past the 90-second limit in the brief. Nothing else was flagged.",
  ],
} as const;

/**
 * The dispute queue. Every one of these is the product working: two sides
 * disagreeing and Tomoji ruling on it. `outcome` left out means the case is
 * still open, `"inReview"` means an admin has claimed it.
 */
export type DisputeSpec = {
  openedByRole: "creator" | "company";
  reason:
    | "missingDisclosure"
    | "publishedWithoutApproval"
    | "productMisuse"
    | "postRemoved"
    | "payoutAmount"
    | "paymentNotReceived"
    | "unfairReview"
    | "deadline"
    | "other";
  description: string;
  customReason?: string;
  outcome?: "approved" | "denied" | "closed" | "inReview";
  note?: string;
};

export const DISPUTE_CASES: readonly DisputeSpec[] = [
  {
    openedByRole: "creator",
    reason: "payoutAmount",
    description:
      "The payout came to $412 but the post did 340k views against a $2.50 CPM and a $1,500 cap. " +
      "I think the variable part was settled against an early reading.",
  },
  {
    openedByRole: "company",
    reason: "missingDisclosure",
    description:
      "The published post has no paid-partnership label. The brief asked for it in the first frame " +
      "and the approved draft had it.",
    outcome: "inReview",
  },
  {
    openedByRole: "creator",
    reason: "unfairReview",
    description:
      "Changes were requested for a claim I took straight from the product's own docs. " +
      "Happy to change it, but I would like someone to look at the review.",
    outcome: "approved",
    note: "The claim matched the documentation at the time of filming. Review overturned and the draft is approved.",
  },
  {
    openedByRole: "company",
    reason: "publishedWithoutApproval",
    description:
      "A second video went up on the same brief that never came through review. " +
      "The one we approved is still live and fine.",
    outcome: "denied",
    note: "The second post is the creator's own content and falls outside the brief. No breach of the agreement.",
  },
  {
    openedByRole: "creator",
    reason: "paymentNotReceived",
    description:
      "Payout shows transferred six days ago and nothing has landed in my Stripe balance.",
    outcome: "closed",
    note: "Settled directly between the two sides. The transfer cleared on the creator's next payout date.",
  },
  {
    openedByRole: "company",
    reason: "other",
    customReason: "Brand guidelines",
    description:
      "The video uses our old logo throughout. Not a breach of the brief, but we would like it swapped " +
      "before the post is boosted.",
  },
  {
    openedByRole: "creator",
    reason: "deadline",
    description:
      "The brief gave two weeks and the review came back on day thirteen asking for a reshoot. " +
      "I can do it, but not inside the original deadline.",
    outcome: "approved",
    note: "The change request arrived late enough to make the deadline unreachable. Deadline extended by a week.",
  },
  {
    openedByRole: "creator",
    reason: "payoutAmount",
    description:
      "Two payouts settled for the same deliverable and the second one is for $18. " +
      "I think the first settled against a partial reading.",
    outcome: "inReview",
  },
  {
    openedByRole: "company",
    reason: "productMisuse",
    description:
      "The video shows the product configured in a way we explicitly warn against in the docs, " +
      "and it is presented as the recommended setup.",
    outcome: "approved",
    note: "The configuration shown contradicts the published guidance. The creator has agreed to re-record the middle section.",
  },
  {
    openedByRole: "creator",
    reason: "unfairReview",
    description:
      "Third change request on the same draft, each one asking for something the previous " +
      "review did not mention.",
  },
  {
    openedByRole: "company",
    reason: "postRemoved",
    description:
      "The post was live for four days and is now gone from the creator's profile. " +
      "We paid the fixed fee on day one.",
    outcome: "denied",
    note: "The post was removed by X, not by the creator, and has since been restored. No breach.",
  },
  {
    openedByRole: "creator",
    reason: "paymentNotReceived",
    description:
      "Approved eleven days ago, still showing as queued. My Stripe account has been verified since October.",
    outcome: "inReview",
  },
  {
    openedByRole: "company",
    reason: "missingDisclosure",
    description:
      "The thread's first post has the label but the video quoted in post four does not, " +
      "and that is the one being shared.",
    outcome: "closed",
    note: "The creator added the label to the quoted post within the hour. Both sides asked to close it.",
  },
  {
    openedByRole: "creator",
    reason: "other",
    customReason: "Brief changed after acceptance",
    description:
      "The content requirements were edited three days after I accepted, and the new version " +
      "asks for a format I did not agree to.",
  },
];
