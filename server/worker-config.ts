import { parseConfig, type AppConfig } from './config-shared.ts';

export interface WorkerConfigEnv {
  APP_ENV?: string;
  APP_SECRET?: string;
  APP_BASE_URL?: string;
  APP_ORIGINS?: string;
  ADMIN_EMAILS?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  TRUST_PROXY?: string;
  GITHUB_TOKEN?: string;
}

export function loadWorkerConfig(
  env: WorkerConfigEnv,
  requestOrigin: string,
  appSecret: string,
): AppConfig {
  const isProduction = env.APP_ENV !== 'development';
  const config = parseConfig(
    {
      NODE_ENV: isProduction ? 'production' : 'development',
      PORT: '3000',
      HOST: '127.0.0.1',
      TRUST_PROXY: env.TRUST_PROXY ?? (isProduction ? '1' : '0'),
      DATABASE_PATH: 'd1:DB',
      APP_SECRET: appSecret,
      APP_BASE_URL: env.APP_BASE_URL || requestOrigin,
      APP_ORIGINS: env.APP_ORIGINS,
      ADMIN_EMAILS: env.ADMIN_EMAILS,
      RESEND_API_KEY: env.RESEND_API_KEY,
      EMAIL_FROM: env.EMAIL_FROM,
      GITHUB_TOKEN: env.GITHUB_TOKEN,
    },
    { appBaseUrlFallback: requestOrigin, allowMissingEmail: true },
  );
  config.serveFrontend = true;
  return config;
}
