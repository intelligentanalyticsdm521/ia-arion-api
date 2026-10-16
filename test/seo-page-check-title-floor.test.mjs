// Check this page: the title-length check has a floor (16 Oct 2026, from the
// dev click of SEO run 1: a four-character title, "Home", was marked Good).
// Under 30 characters reads Improve with words that say what to aim for;
// 30 to 60 is Good; 61 to 70 Improve (Google cuts it); longer is Fix.
//
// MUTATION (made once, this file red, restored): titleLengthStatus without the
// floor (n <= 60 is pass) -> "a short title is Improve, not Good".
import test from "node:test";
import assert from "node:assert/strict";
import { titleLengthStatus, titleLengthWords, TITLE_MIN } from "../lib/seoPageCheck.js";

test("a short title is Improve, not Good; 30 to 60 is Good; over 60 is Improve, over 70 Fix", () => {
  assert.equal(TITLE_MIN, 30);
  assert.equal(titleLengthStatus(4), "warn", "Home (4 characters) is not a good title");
  assert.equal(titleLengthStatus(29), "warn");
  assert.equal(titleLengthStatus(30), "pass");
  assert.equal(titleLengthStatus(60), "pass");
  assert.equal(titleLengthStatus(61), "warn");
  assert.equal(titleLengthStatus(70), "warn");
  assert.equal(titleLengthStatus(71), "fail");
});

test("the words say what to aim for", () => {
  assert.equal(titleLengthWords(4), "4 characters. Google shows about 60, and a title this short says too little; aim for 30 to 60 characters that name the service and the place.");
  assert.equal(titleLengthWords(45), "45 characters. Google shows about 60.");
  assert.equal(titleLengthWords(45, " (not counting your site name, if your settings add it)"), "45 characters (not counting your site name, if your settings add it). Google shows about 60.");
  assert.equal(titleLengthWords(66), "66 characters. Google cuts titles at about 60, so the end will not show.");
});
