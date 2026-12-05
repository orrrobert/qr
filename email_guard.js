// Scan-time email guard for the check-in form.
//
// The rules come from email_rules.js, which is generated from
// myphotoapp2/email_guard.py so the form and the booth always agree.
// Do not hand-edit the rules here; regenerate that file instead.
//
// Two tiers, matching how Google Docs handles a typo:
//
//   fix     -- an unambiguous slip (gmail.con, hotmial.com). Applied
//              silently, then SHOWN on the confirmation screen so the
//              client can see what happened. No prompt, no friction.
//
//   confirm -- a real alternative exists (gma.com is registered,
//              'yahoo' has no TLD). The client is asked, never silently
//              rewritten and never silently rejected.
//
//   block   -- nothing sensible can be inferred (two addresses
//              concatenated). The client must retype it.

const EMAIL_RE = /^[^@\s]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

// Short alias for the generated rule tables.
const R = EMAIL_RULES;

function isProtected(addr) {
  const at = addr.lastIndexOf("@");
  if (at < 0) return false;
  const domain = addr.slice(at + 1).toLowerCase();
  return R.protectedAddresses.includes(addr.toLowerCase()) ||
         R.protectedDomains.includes(domain);
}

function misplacedProvider(domain) {
  // Digits pushed in front of a provider: the '@'-misplacement corruption.
  // Cannot be repaired from the address alone, so it is never guessed.
  for (const provider of R.canonical) {
    if (!domain.endsWith(provider)) continue;
    const prefix = domain.slice(0, domain.length - provider.length);
    if (prefix && /\d$/.test(prefix)) return { prefix, provider };
  }
  return null;
}

function lookalikeFix(domain) {
  for (let i = 0; i < domain.length; i++) {
    const swaps = R.lookalike[domain[i]] || [];
    for (const s of swaps) {
      const variant = domain.slice(0, i) + s + domain.slice(i + 1);
      if (R.canonical.includes(variant)) return variant;
    }
  }
  return null;
}

function doubleEndingFix(domain) {
  for (const provider of R.canonical) {
    const tld = provider.split(".").pop();
    if (domain === provider + "." + tld) return provider;
  }
  return null;
}

function checkEmail(raw) {
  const original = raw;
  let addr = (raw || "").trim();
  if (!addr) return { status: "block", email: "", reason: "Please enter your email address." };

  // A doubled '@' with nothing between it is a genuine scanner/keyboard
  // slip. With content between two '@' it would discard real characters,
  // so that case is blocked instead. This runs BEFORE the protected check
  // so that 'roytaylor@@roborr.com' is collapsed like any other address
  // rather than slipping through as a protected identity.
  let doubledAtFixed = false;
  if ((addr.match(/@/g) || []).length > 1) {
    const collapsed = addr.replace(/@{2,}/g, "@");
    if ((collapsed.match(/@/g) || []).length === 1 && EMAIL_RE.test(collapsed)) {
      addr = collapsed; doubledAtFixed = true;
    } else {
      return { status: "block", email: "", reason: "That doesn't look like one email address. Please retype it." };
    }
  }

  // Robert's own test identities are never touched -- checked before any
  // case folding, so his uppercase spelling survives verbatim. A repaired
  // doubled '@' is still reported as a fix, so the client sees it.
  if (isProtected(addr)) {
    if (doubledAtFixed) {
      return { status: "fix", email: addr,
               reason: "an extra @ sign was removed" };
    }
    return { status: "ok", email: addr, reason: "" };
  }

  addr = addr.replace(/\s+/g, "").toLowerCase();

  const at = addr.lastIndexOf("@");
  if (at < 0) return { status: "block", email: "", reason: "An email address needs an @ sign." };
  let local = addr.slice(0, at), domain = addr.slice(at + 1);
  // A trailing underscore is a scanner artefact; strip it from both halves
  // so the form and the booth produce the same stored address.
  local = local.replace(/_+$/, "");
  domain = domain.replace(/_+$/, "");

  if (!local) return { status: "block", email: "", reason: "There's no name before the @." };
  if (R.placeholder.includes(domain)) {
    return { status: "block", email: "", reason: "That address can't receive email. Please use your own." };
  }

  const mp = misplacedProvider(domain);
  if (mp) {
    return { status: "block", email: "",
             reason: "That address looks scrambled. Please retype it carefully." };
  }

  // ---- unambiguous typos: fix silently, reveal on the confirmation ----
  if (R.knownTypo[domain]) {
    return { status: "fix", email: local + "@" + R.knownTypo[domain],
             reason: domain + " corrected to " + R.knownTypo[domain] };
  }
  if (R.safeTypo[domain]) {
    return { status: "fix", email: local + "@" + R.safeTypo[domain],
             reason: domain + " corrected to " + R.safeTypo[domain] };
  }
  if (R.generatedTypo[domain]) {
    return { status: "fix", email: local + "@" + R.generatedTypo[domain],
             reason: domain + " corrected to " + R.generatedTypo[domain] };
  }
  if (R.canonical.includes(domain) || R.realRegional.includes(domain)) {
    if (doubledAtFixed) {
      return { status: "fix", email: local + "@" + domain,
               reason: "an extra @ sign was removed" };
    }
    return { status: "ok", email: local + "@" + domain, reason: "" };
  }
  const look = lookalikeFix(domain);
  if (look) return { status: "fix", email: local + "@" + look, reason: domain + " corrected to " + look };
  const dbl = doubleEndingFix(domain);
  if (dbl) return { status: "fix", email: local + "@" + dbl, reason: domain + " corrected to " + dbl };

  // ---- a real alternative exists: ask, never assume --------------------
  if (R.neverCorrect.includes(domain)) {
    const guess = R.canonical.find(p => p.startsWith(domain.split(".")[0].slice(0, 3)));
    return { status: "confirm", email: addr,
             suggestion: guess ? local + "@" + guess : null,
             reason: domain + " is a real domain, but it is often a typo for " + (guess || "a common provider") + "." };
  }
  if (!domain.includes(".")) {
    const guess = R.canonical.find(p => p.startsWith(domain + "."));
    return { status: "confirm", email: addr,
             suggestion: guess ? local + "@" + guess : null,
             reason: "That address is missing its ending (like .com or .ca)." };
  }

  if (!EMAIL_RE.test(addr)) {
    return { status: "block", email: "", reason: "That doesn't look like a valid email address." };
  }
  // The doubled '@' is repaired, and the client is told -- it is a slip of
  // the keyboard rather than a spelling error, so it is worth surfacing.
  if (doubledAtFixed) {
    return { status: "fix", email: local + "@" + domain,
             reason: "an extra @ sign was removed" };
  }
  return { status: "ok", email: local + "@" + domain, reason: "" };
}
