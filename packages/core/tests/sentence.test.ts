import { expect, test } from "vite-plus/test";
import { sentence } from "../src/index";

test("a sentence that starts with an email keeps the email as it is", () => {
  expect(sentence("publisher@acme.iam.gserviceaccount.com can't add versions")).toBe(
    "publisher@acme.iam.gserviceaccount.com can't add versions.",
  );
  expect(sentence("deploy-publisher@acme.iam.gserviceaccount.com can't add versions")).toBe(
    "deploy-publisher@acme.iam.gserviceaccount.com can't add versions.",
  );
  expect(sentence("the token can't list buckets")).toBe("The token can't list buckets.");
});
