/**
 * Every question the wizard asks the Decisions API. Edit wording here.
 * Programs pick theirs from `QUESTIONS` by key in `ProgramConfig.decisions`;
 * each key is the question's name.
 */

import { choice, defineQuestions, predicate } from './builders';
import { FRAMEWORK_CHOICES } from './framework';
import type { DecisionQuestionSpec } from './types';
import type { DecisionQuestionKey } from '@programs/program-contract';

export const QUESTIONS = defineQuestions({
  // ── What the project is ──────────────────────────────────────────

  // Asked by: posthog-integration, replay-vision
  framework: choice({
    ask: 'Which framework or platform should the PostHog wizard integrate first? Judge from the dependencies and file tree. If several apps exist, pick the primary user-facing application. Prefer the most specific framework; use a language fallback only when no framework matches.',
    choices: FRAMEWORK_CHOICES,
    purpose: 'Confirm which framework integration to set up.',
  }),

  // Asked by: posthog-integration
  is_monorepo: predicate({
    ask: 'This repository holds several independently deployable apps or packages.',
    purpose: 'Decide whether to offer a choice of app.',
  }),

  // Asked by: posthog-integration
  product_category: choice({
    ask: 'Which kind of product does this code build? Judge from its routes, dependencies and file names.',
    choices: {
      saas: 'Software-as-a-service product with user accounts',
      ecommerce: 'Online store or checkout-centric product',
      marketing_site: 'Marketing or landing site',
      content_site: 'Documentation, blog or content site',
      internal_tool: 'Internal dashboard or back-office tool',
      ai_app: 'AI-first product (chat, agents, generation)',
      api_service: 'Headless API or backend service',
      mobile_app: 'Mobile application',
      library_or_cli: 'Library, SDK or developer CLI',
      other: null,
    },
    purpose: 'Shape the event plan and starter dashboard.',
  }),

  // Asked by: error-tracking, replay-vision
  web_frontend: predicate({
    ask: 'There is a browser-rendered web frontend: pages or components that run in a browser.',
    purpose:
      'Decide whether browser-side setup applies: session replay, browser error capture.',
  }),

  // Asked by: error-tracking, posthog-integration
  server_runtime: predicate({
    ask: 'There is a server runtime that handles requests or jobs: an API, a web server, workers or serverless functions.',
    purpose: 'Decide whether server-side setup applies: server error capture.',
  }),

  // Asked by: self-driving, replay-vision
  primary_user_flow: choice({
    ask: 'Which user flow looks most central to this product? Judge from its routes, pages and file names.',
    choices: {
      signup_onboarding: 'Sign-up and onboarding',
      checkout_purchase: 'Checkout or purchase',
      search_browse: 'Search or browsing a catalog',
      content_consumption: 'Reading or watching content',
      creation_editing: 'Creating or editing things',
      dashboard_reporting: 'Dashboards and reporting',
      collaboration: 'Collaboration or messaging',
      other: null,
    },
    purpose:
      'Scope the first scanners and insights to the flow that matters most.',
  }),

  // Asked by: self-driving
  user_login: predicate({
    ask: 'The app has a sign-in flow, so events can be tied to a signed-in user.',
    purpose: 'Decide whether to identify users at sign-in.',
  }),

  // ── Which tasks apply ────────────────────────────────────────────

  // Asked by: posthog-integration, ai-observability
  calls_llm_api: predicate({
    ask: 'App code calls an LLM API (OpenAI, Anthropic, Gemini, …), with or without an SDK.',
    purpose: 'Decide whether AI Observability applies.',
  }),

  // Asked by: posthog-integration
  structured_logging: predicate({
    ask: 'The project uses a structured logging library, such as winston, pino, structlog, loguru, monolog, zap, slog or tracing.',
    purpose: 'Decide whether Logs applies.',
  }),

  // Asked by: posthog-integration
  otel_exporter: predicate({
    ask: 'The project uses OpenTelemetry or an OTLP exporter (@opentelemetry/*, opentelemetry-sdk, an otel collector config).',
    purpose: 'Decide whether Logs can use the OTLP path.',
  }),

  // Asked by: posthog-integration
  // Overlaps the tool catalog: packages like dd-trace or newrelic are lookups.
  // This also reads agent config files and env key names the catalog doesn't match.
  observability_stack: choice({
    ask: "Which observability tool already receives this backend's logs or traces? Judge from packages such as dd-trace or newrelic, files such as datadog.yaml or newrelic.js, and env key names such as DD_API_KEY.",
    choices: {
      datadog: 'Datadog',
      new_relic: 'New Relic',
      sentry: 'Sentry',
      splunk: 'Splunk',
      grafana: 'Grafana, Loki or Tempo',
      honeycomb: 'Honeycomb',
      elastic: 'Elastic or Logstash',
      otel_collector: 'OpenTelemetry to a self-hosted collector',
      none: 'None',
      other: null,
    },
    purpose:
      'Learn what the backend already uses for logs or traces, before setting up Logs.',
  }),

  // ── Source maps ──────────────────────────────────────────────────

  // Asked by: error-tracking-upload-source-maps
  ships_minified_js: predicate({
    ask: 'The project ships bundled or minified JavaScript to browsers or devices, so its stack traces need source maps.',
    purpose: 'Decide whether source-map upload applies.',
  }),

  // Asked by: error-tracking-upload-source-maps
  build_tool: choice({
    ask: 'Which tool builds the JavaScript that ships to users? When a framework owns the build, answer the framework.',
    choices: {
      nextjs: 'Next.js build',
      nuxt: 'Nuxt build',
      angular: 'Angular CLI',
      vite: 'Vite',
      webpack: 'Webpack',
      rollup: 'Rollup',
      react_native: 'React Native or Expo (Metro)',
      none: 'No JavaScript build',
      other: null,
    },
    purpose: 'Confirm which source-map upload variant fits the build.',
  }),

  // Asked by: error-tracking-upload-source-maps
  deploy_platform: choice({
    ask: 'Where does this project appear to deploy? Judge from files such as vercel.json, netlify.toml, wrangler.toml, fly.toml, Procfile or a Dockerfile.',
    choices: {
      vercel: 'Vercel',
      netlify: 'Netlify',
      cloudflare: 'Cloudflare',
      fly: 'Fly.io',
      heroku: 'Heroku',
      container: 'A container image (Dockerfile)',
      other: null,
    },
    purpose: 'Find the build step that source-map uploads hook into.',
  }),

  // ── Data warehouse and revenue ───────────────────────────────────

  // Asked by: warehouse-source
  owns_database: predicate({
    ask: 'The app keeps its own database, with ORM models, schema files or migrations (Prisma, Drizzle, TypeORM, SQLAlchemy, Django models, ActiveRecord, Ecto).',
    purpose: "Decide whether to suggest importing the app's own database.",
  }),

  // Asked by: warehouse-destination
  runs_data_warehouse: choice({
    ask: "Which analytics data warehouse does this team already run? Judge from dbt adapters, warehouse client packages, env key names such as SNOWFLAKE_ACCOUNT, and pipeline configs. Answer none when the only database is the app's own.",
    choices: {
      bigquery: 'BigQuery',
      snowflake: 'Snowflake',
      redshift: 'Redshift',
      databricks: 'Databricks',
      s3: 'An S3 or S3-compatible data lake',
      azure_blob: 'Azure Blob Storage',
      none: 'None',
      other: null,
    },
    purpose: 'Decide which warehouse to offer as an export destination.',
  }),

  // Asked by: revenue-analytics
  billing_code: predicate({
    ask: 'The app runs billing or checkout code, such as subscriptions, charges or invoices.',
    purpose: 'Decide whether revenue analytics applies.',
  }),

  // ── MCP analytics ────────────────────────────────────────────────

  // Asked by: mcp-analytics
  is_mcp_server: predicate({
    ask: 'This project implements an MCP (Model Context Protocol) server, with an MCP SDK or its own tool handlers.',
    purpose: 'Decide whether MCP analytics applies.',
  }),
});

/** A question's key in the catalog, which is also its name. Programs declare these in `ProgramConfig.decisions`. */
export type QuestionKey = keyof typeof QUESTIONS;

// Typecheck fails when the program contract's key list and this catalog differ.
type SameKeys<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : false
  : false;
type Assert<T extends true> = T;
export type QuestionKeysMatch = Assert<
  SameKeys<QuestionKey, DecisionQuestionKey>
>;

// ── Asked per repository: their choices are the folders found ──────

/** Choice value meaning "this folder is none of the targets, or not an app". */
export const NOT_A_TARGET = 'none';

export function projectTargetName(index: number): string {
  return `project_${index}_target`;
}

/**
 * Asked once per candidate folder: which of the caller's targets it is. Asked
 * by project detection, so by every program with a project picker:
 * error-tracking, self-driving, error-tracking-upload-source-maps, and CI scoping.
 */
export function projectTargetQuestion(
  index: number,
  dir: string,
  targets: ReadonlyArray<{ id: string; name: string }>,
  purpose: string,
): DecisionQuestionSpec {
  return {
    name: projectTargetName(index),
    ...choice({
      ask: `Which of these is the project rooted at \`${dir}\`? Judge from its own dependencies and files. When several match, answer the one listed first. Answer ${NOT_A_TARGET} when it matches none, or when it is a shared library, config or tooling package rather than an app.`,
      choices: {
        ...Object.fromEntries(targets.map((t) => [t.id, t.name])),
        [NOT_A_TARGET]: 'None of these, or not an app',
      },
      purpose: `Find the projects to ${purpose}.`,
    }),
  };
}

export const PRIMARY_APP = 'primary_app';

/** Which candidate folder is the main app. Ask only with two or more folders. Asked by project detection, as above. */
export function primaryAppQuestion(
  dirs: readonly string[],
): DecisionQuestionSpec {
  return {
    name: PRIMARY_APP,
    ...choice({
      ask: 'Which folder holds the main user-facing app of this repository?',
      choices: Object.fromEntries(dirs.map((dir) => [dir, null])),
      purpose: 'Suggest which app to set up first.',
    }),
  };
}
