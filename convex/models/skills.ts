import { apiError } from "../lib/errors";
import {
  catalogOption,
  listCatalogOptions,
  requireCatalogOption,
  type CatalogOption,
} from "./catalog";

/** Predefined options from Figma's Skills dropdown specification (5386:3196). */
export const SKILLS = [
  // Programming Languages
  { name: "javascript", label: "JavaScript" },
  { name: "typescript", label: "TypeScript" },
  { name: "python", label: "Python" },
  { name: "java", label: "Java" },
  { name: "c", label: "C" },
  { name: "c-plus-plus", label: "C++" },
  { name: "c-sharp", label: "C#" },
  { name: "go", label: "Go" },
  { name: "rust", label: "Rust" },
  { name: "ruby", label: "Ruby" },
  { name: "php", label: "PHP" },
  { name: "swift", label: "Swift" },
  { name: "kotlin", label: "Kotlin" },
  { name: "dart", label: "Dart" },
  { name: "scala", label: "Scala" },
  { name: "r", label: "R" },
  { name: "elixir", label: "Elixir" },
  { name: "haskell", label: "Haskell" },
  { name: "lua", label: "Lua" },
  { name: "perl", label: "Perl" },
  { name: "bash-shell", label: "Bash / Shell" },
  { name: "powershell", label: "PowerShell" },
  { name: "sql", label: "SQL" },
  { name: "solidity", label: "Solidity" },
  // Frontend
  { name: "html", label: "HTML" },
  { name: "css", label: "CSS" },
  { name: "sass", label: "Sass" },
  { name: "tailwind-css", label: "Tailwind CSS" },
  { name: "react", label: "React" },
  { name: "nextjs", label: "Next.js" },
  { name: "vue", label: "Vue" },
  { name: "nuxt", label: "Nuxt" },
  { name: "angular", label: "Angular" },
  { name: "svelte", label: "Svelte" },
  { name: "sveltekit", label: "SvelteKit" },
  { name: "astro", label: "Astro" },
  { name: "redux", label: "Redux" },
  { name: "webpack", label: "Webpack" },
  { name: "vite", label: "Vite" },
  { name: "threejs", label: "Three.js" },
  { name: "accessibility", label: "Accessibility (a11y)" },
  // Backend
  { name: "nodejs", label: "Node.js" },
  { name: "express", label: "Express" },
  { name: "nestjs", label: "NestJS" },
  { name: "deno", label: "Deno" },
  { name: "bun", label: "Bun" },
  { name: "django", label: "Django" },
  { name: "flask", label: "Flask" },
  { name: "fastapi", label: "FastAPI" },
  { name: "ruby-on-rails", label: "Ruby on Rails" },
  { name: "laravel", label: "Laravel" },
  { name: "spring-boot", label: "Spring Boot" },
  { name: "asp-net", label: "ASP.NET" },
  { name: "graphql", label: "GraphQL" },
  { name: "rest-apis", label: "REST APIs" },
  { name: "grpc", label: "gRPC" },
  { name: "websockets", label: "WebSockets" },
  { name: "microservices", label: "Microservices" },
  // Mobile
  { name: "ios-development", label: "iOS Development" },
  { name: "android-development", label: "Android Development" },
  { name: "react-native", label: "React Native" },
  { name: "flutter", label: "Flutter" },
  { name: "swiftui", label: "SwiftUI" },
  { name: "jetpack-compose", label: "Jetpack Compose" },
  { name: "expo", label: "Expo" },
  // Databases
  { name: "postgresql", label: "PostgreSQL" },
  { name: "mysql", label: "MySQL" },
  { name: "sqlite", label: "SQLite" },
  { name: "microsoft-sql-server", label: "Microsoft SQL Server" },
  { name: "oracle", label: "Oracle" },
  { name: "mongodb", label: "MongoDB" },
  { name: "redis", label: "Redis" },
  { name: "dynamodb", label: "DynamoDB" },
  { name: "cassandra", label: "Cassandra" },
  { name: "elasticsearch", label: "Elasticsearch" },
  { name: "firebase", label: "Firebase" },
  { name: "supabase", label: "Supabase" },
  { name: "neo4j", label: "Neo4j" },
  { name: "prisma", label: "Prisma" },
  { name: "snowflake", label: "Snowflake" },
  { name: "bigquery", label: "BigQuery" },
  // Cloud & DevOps
  { name: "aws", label: "AWS" },
  { name: "google-cloud", label: "Google Cloud" },
  { name: "microsoft-azure", label: "Microsoft Azure" },
  { name: "vercel", label: "Vercel" },
  { name: "netlify", label: "Netlify" },
  { name: "cloudflare", label: "Cloudflare" },
  { name: "docker", label: "Docker" },
  { name: "kubernetes", label: "Kubernetes" },
  { name: "terraform", label: "Terraform" },
  { name: "ansible", label: "Ansible" },
  { name: "ci-cd", label: "CI/CD" },
  { name: "github-actions", label: "GitHub Actions" },
  { name: "jenkins", label: "Jenkins" },
  { name: "linux", label: "Linux" },
  { name: "nginx", label: "Nginx" },
  { name: "serverless", label: "Serverless" },
  { name: "monitoring-observability", label: "Monitoring & Observability" },
  // Data & AI
  { name: "machine-learning", label: "Machine Learning" },
  { name: "deep-learning", label: "Deep Learning" },
  { name: "data-science", label: "Data Science" },
  { name: "data-engineering", label: "Data Engineering" },
  { name: "data-analysis", label: "Data Analysis" },
  { name: "data-visualization", label: "Data Visualization" },
  { name: "pandas", label: "Pandas" },
  { name: "numpy", label: "NumPy" },
  { name: "tensorflow", label: "TensorFlow" },
  { name: "pytorch", label: "PyTorch" },
  { name: "scikit-learn", label: "scikit-learn" },
  { name: "llms", label: "LLMs" },
  { name: "prompt-engineering", label: "Prompt Engineering" },
  { name: "natural-language-processing", label: "Natural Language Processing" },
  { name: "computer-vision", label: "Computer Vision" },
  { name: "apache-spark", label: "Apache Spark" },
  { name: "kafka", label: "Kafka" },
  { name: "airflow", label: "Airflow" },
  { name: "dbt", label: "dbt" },
  { name: "tableau", label: "Tableau" },
  { name: "power-bi", label: "Power BI" },
  // Security
  { name: "cybersecurity", label: "Cybersecurity" },
  { name: "penetration-testing", label: "Penetration Testing" },
  { name: "application-security", label: "Application Security" },
  { name: "cloud-security", label: "Cloud Security" },
  { name: "network-security", label: "Network Security" },
  { name: "cryptography", label: "Cryptography" },
  { name: "identity-access-management", label: "Identity & Access Management" },
  // Testing & Quality
  { name: "unit-testing", label: "Unit Testing" },
  { name: "jest", label: "Jest" },
  { name: "vitest", label: "Vitest" },
  { name: "cypress", label: "Cypress" },
  { name: "playwright", label: "Playwright" },
  { name: "selenium", label: "Selenium" },
  { name: "qa-automation", label: "QA Automation" },
  // Design & Product
  { name: "ui-design", label: "UI Design" },
  { name: "ux-design", label: "UX Design" },
  { name: "figma", label: "Figma" },
  { name: "prototyping", label: "Prototyping" },
  { name: "product-management", label: "Product Management" },
  { name: "technical-writing", label: "Technical Writing" },
  // Other Tech
  { name: "git", label: "Git" },
  { name: "blockchain-web3", label: "Blockchain / Web3" },
  { name: "game-development", label: "Game Development" },
  { name: "unity", label: "Unity" },
  { name: "unreal-engine", label: "Unreal Engine" },
  { name: "embedded-systems", label: "Embedded Systems" },
  { name: "iot", label: "IoT" },
  { name: "ar-vr", label: "AR / VR" },
  { name: "systems-design", label: "Systems Design" },
  { name: "open-source", label: "Open Source" },
] as const;

export const skill = catalogOption;
export type Skill = CatalogOption;

/** Most skills an opportunity or creator can pick. */
export const MAX_SKILLS = 20;

/** Lists the predefined skill options, optionally matching a name or display label. */
export function listSkills(search?: string): Skill[] {
  return listCatalogOptions(SKILLS, search);
}

/** Resolves a known skill name or display label; rejects unsupported values with invalid_skill. */
export function requireSkill(input: string): string {
  return requireCatalogOption(SKILLS, input, "skill");
}

/**
 * Returns the stored names with repeats removed, keeping their order.
 *
 * @throws `invalid_state` with `invalid_skill` for a name not on the list, or
 * `too_many_skills` for more than `MAX_SKILLS`.
 */
export function requireSkills(names: string[]): string[] {
  const unique = [...new Set(names.map(requireSkill))];
  if (unique.length > MAX_SKILLS) {
    throw apiError("invalid_state", { reason: "too_many_skills", max: MAX_SKILLS });
  }
  return unique;
}
