import type { IssuerKind } from "@keypin/core";
import { CloudflareIssuer } from "./issuer";
import {
  cloudflareIssuerRules,
  cloudflareR2IssuerRules,
  type CloudflareTokenSpec,
  type R2CredentialsSpec,
} from "./rules";

export const cloudflareIssuer: IssuerKind<CloudflareTokenSpec> = {
  ...cloudflareIssuerRules,
  adminExpiry: true,
  connect: ({ accountId }, admin, fetch) =>
    new CloudflareIssuer({
      admin: async () => admin,
      ...(accountId === undefined ? {} : { accountId }),
      ...(fetch === undefined ? {} : { fetch }),
    }),
};

export const cloudflareR2Issuer: IssuerKind<R2CredentialsSpec> = {
  ...cloudflareR2IssuerRules,
  adminExpiry: true,
  connect: ({ accountId, bucket }, admin, fetch) =>
    new CloudflareIssuer({
      admin: async () => admin,
      accountId,
      r2: true,
      ...(bucket === undefined ? {} : { bucket }),
      ...(fetch === undefined ? {} : { fetch }),
    }),
};
