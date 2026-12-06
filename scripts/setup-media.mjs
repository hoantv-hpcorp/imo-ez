import { randomUUID } from "node:crypto";

const bucketName = "exam-media";

async function setupMedia() {
  const projectUrl = process.env.MEDIA_SUPABASE_URL;
  const adminKey = process.env.MEDIA_SUPABASE_ADMIN_KEY;
  const publishableKey = process.env.MEDIA_SUPABASE_PUBLISHABLE_KEY;
  if (!projectUrl || !adminKey || !publishableKey) {
    throw new Error("Set the media URL, administrator key and publishable key in the provisioning shell.");
  }

  const origin = new URL(projectUrl);
  const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
  if (origin.protocol !== "https:" && !(isLocal && origin.protocol === "http:")) {
    throw new Error("Use HTTPS for hosted Supabase.");
  }

  function headers(key) {
    if (!key) return {};
    const jwt = key.startsWith("eyJ");
    return jwt ? { apikey: key, authorization: `Bearer ${key}` } : { apikey: key };
  }

  function request(path, key, { method = "GET", body, contentType } = {}) {
    return fetch(new URL(`/storage/v1/${path}`, origin), {
      method,
      headers: { ...headers(key), ...(contentType ? { "content-type": contentType } : {}) },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  }

  async function checked(response, operation) {
    const result = await response;
    if (!result.ok) throw new Error(`${operation} returned HTTP ${result.status}.`);
    return result;
  }

  const listing = await checked(request("bucket", adminKey), "Listing buckets");
  const buckets = await listing.json();
  if (!buckets.some(({ id }) => id === bucketName)) {
    await checked(request("bucket", adminKey, {
      method: "POST",
      body: JSON.stringify({ id: bucketName, name: bucketName, public: false }),
      contentType: "application/json",
    }), "Creating the media bucket");
  }
  const details = await checked(request(`bucket/${bucketName}`, adminKey), "Reading the media bucket");
  if ((await details.json()).public !== false) throw new Error(`${bucketName} must be private.`);

  const fixture = `f2-verification-${randomUUID()}.txt`;
  const payload = "F2 private Storage check";
  const object = `${bucketName}/${fixture}`;
  await checked(request(`object/${object}`, adminKey, {
    method: "POST",
    body: payload,
    contentType: "text/plain",
  }), "Uploading the temporary media fixture");

  try {
    const read = await checked(
      request(`object/authenticated/${object}`, adminKey),
      "Reading the temporary media fixture as the administrator",
    );
    if (await read.text() !== payload) throw new Error("Media fixture contents did not match.");
    for (const key of [undefined, publishableKey]) {
      for (const route of ["authenticated", "public"]) {
        const result = await request(`object/${route}/${object}`, key);
        await result.body?.cancel();
        if (![400, 401, 403, 404].includes(result.status)) {
          throw new Error(`Unauthenticated ${route} request returned HTTP ${result.status}.`);
        }
      }
    }
  } finally {
    await checked(request(`object/${bucketName}`, adminKey, {
      method: "DELETE",
      body: JSON.stringify({ prefixes: [fixture] }),
      contentType: "application/json",
    }), "Removing the temporary media fixture");
  }
}

try {
  await setupMedia();
  console.log("Verified the private exam-media bucket and unauthenticated read denial.");
} catch (error) {
  console.error(`Media setup failed. ${error.message}`);
  process.exitCode = 1;
}
