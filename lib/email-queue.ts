import { connectToDatabase } from "./db";
import { EmailQueue, EmailQueueType } from "@/models/EmailQueue";
import { User } from "@/models/User";
import { sendBrevoEmail, getAppUrl, buildJobAlertEmail } from "./brevo";

declare global {
  // eslint-disable-next-line no-var
  var __codifypro_email_queue_running: boolean | undefined;
}

const RETRY_BACKOFF_MS = [
  60 * 1000, // 1 min after 1st failure
  5 * 60 * 1000, // 5 min after 2nd failure
  15 * 60 * 1000, // 15 min after 3rd failure
];
const STALE_LOCK_MS = 5 * 60 * 1000; // Recover crashed workers after 5 minutes

export interface EnqueueEmailInput {
  toEmail: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
  type?: EmailQueueType;
  jobId?: string;
  batchId?: string;
  maxAttempts?: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Enqueue a single transactional/notification email into MongoDB.
 */
export async function enqueueEmail(input: EnqueueEmailInput) {
  const conn = await connectToDatabase();
  if (!conn) {
    throw new Error("DATABASE_UNAVAILABLE");
  }

  return EmailQueue.create({
    toEmail: input.toEmail.trim().toLowerCase(),
    toName: input.toName || "",
    subject: input.subject,
    htmlContent: input.htmlContent,
    textContent: input.textContent || "",
    type: input.type || "system",
    jobId: input.jobId,
    batchId: input.batchId,
    status: "pending",
    attempts: 0,
    maxAttempts: input.maxAttempts ?? 3,
    nextRetryAt: new Date(),
  });
}

/**
 * Enqueue a professional new-job email broadcast to all active users (or seekers only).
 * Deduplicates recipients, persists items in MongoDB, and starts async draining.
 */
export async function enqueueJobBroadcast(
  job: any,
  options?: {
    appUrl?: string;
    audience?: "all" | "seekers";
    autoProcess?: boolean;
  }
): Promise<{ batchId: string; queuedCount: number; audience: "all" | "seekers" }> {
  const conn = await connectToDatabase();
  if (!conn) {
    throw new Error("DATABASE_UNAVAILABLE");
  }

  const audience = options?.audience === "seekers" ? "seekers" : "all";
  const baseUrl = (options?.appUrl || getAppUrl()).replace(/\/+$/, "");
  const jobId = String(job._id || job.id || "");
  const jobUrl = `${baseUrl}/jobs/${jobId}`;
  const batchId = `job-${jobId || "new"}-${Date.now()}`;

  const query: any = {
    isActive: { $ne: false },
    email: { $exists: true, $ne: "" },
  };
  if (audience === "seekers") {
    query.role = "seeker";
  }

  const users = await User.find(query).select("email name role").lean();

  const seenEmails = new Set<string>();
  const docs: any[] = [];

  for (const user of users || []) {
    const email = String(user.email || "").trim().toLowerCase();
    if (!email || !email.includes("@") || seenEmails.has(email)) continue;
    seenEmails.add(email);

    const { subject, htmlContent, textContent } = buildJobAlertEmail({
      recipientName: user.name || email.split("@")[0] || "there",
      job,
      jobUrl,
    });

    docs.push({
      toEmail: email,
      toName: user.name || "",
      subject,
      htmlContent,
      textContent,
      type: "job_broadcast",
      jobId,
      batchId,
      status: "pending",
      attempts: 0,
      maxAttempts: 3,
      nextRetryAt: new Date(),
    });
  }

  if (docs.length > 0) {
    await EmailQueue.insertMany(docs, { ordered: false });
  }

  if (options?.autoProcess !== false && docs.length > 0) {
    // Non-blocking drain; cron will also pick up any remaining or retried items
    setTimeout(() => {
      processEmailQueue({ batchSize: 25, delayMs: 200 }).catch((err) =>
        console.warn("[EmailQueue] Async drain warning:", err)
      );
    }, 50);
  }

  return { batchId, queuedCount: docs.length, audience };
}

/**
 * Atomically claim and process pending emails with throttling & exponential retry backoff.
 */
export async function processEmailQueue(options?: {
  batchSize?: number;
  delayMs?: number;
}): Promise<{
  skipped?: boolean;
  processed: number;
  sent: number;
  failed: number;
  retried: number;
}> {
  if (global.__codifypro_email_queue_running) {
    return { skipped: true, processed: 0, sent: 0, failed: 0, retried: 0 };
  }

  const conn = await connectToDatabase();
  if (!conn) {
    return { skipped: true, processed: 0, sent: 0, failed: 0, retried: 0 };
  }

  global.__codifypro_email_queue_running = true;
  const batchSize = Math.max(1, Math.min(options?.batchSize ?? 25, 100));
  const delayMs = options?.delayMs ?? 200;

  let processed = 0;
  let sent = 0;
  let failed = 0;
  let retried = 0;

  try {
    // Recover any stale "processing" locks from crashed workers
    const staleThreshold = new Date(Date.now() - STALE_LOCK_MS);
    await EmailQueue.updateMany(
      { status: "processing", lockedAt: { $lt: staleThreshold } },
      { $set: { status: "pending", lockedAt: null } }
    );

    for (let i = 0; i < batchSize; i++) {
      const now = new Date();
      const item = await EmailQueue.findOneAndUpdate(
        {
          status: "pending",
          nextRetryAt: { $lte: now },
          $expr: { $lt: ["$attempts", "$maxAttempts"] },
        },
        {
          $set: { status: "processing", lockedAt: now },
          $inc: { attempts: 1 },
        },
        { sort: { nextRetryAt: 1, createdAt: 1 }, new: true }
      );

      if (!item) break;

      processed++;
      try {
        const result = await sendBrevoEmail({
          toEmail: item.toEmail,
          name: item.toName,
          subject: item.subject,
          htmlContent: item.htmlContent,
          textContent: item.textContent,
        });

        if (result.success) {
          await EmailQueue.updateOne(
            { _id: item._id },
            {
              $set: {
                status: "sent",
                sentAt: new Date(),
                lockedAt: null,
                messageId: result.messageId || "",
                simulated: Boolean(result.simulated),
                lastError: "",
              },
            }
          );
          sent++;
        } else {
          const isFinal = item.attempts >= item.maxAttempts;
          const backoff = RETRY_BACKOFF_MS[Math.min(item.attempts - 1, RETRY_BACKOFF_MS.length - 1)];
          await EmailQueue.updateOne(
            { _id: item._id },
            {
              $set: {
                status: isFinal ? "failed" : "pending",
                lockedAt: null,
                lastError: result.error || "Unknown Brevo SMTP error",
                nextRetryAt: isFinal ? item.nextRetryAt : new Date(Date.now() + backoff),
              },
            }
          );
          if (isFinal) failed++;
          else retried++;
        }
      } catch (err: any) {
        const isFinal = item.attempts >= item.maxAttempts;
        const backoff = RETRY_BACKOFF_MS[Math.min(item.attempts - 1, RETRY_BACKOFF_MS.length - 1)];
        await EmailQueue.updateOne(
          { _id: item._id },
          {
            $set: {
              status: isFinal ? "failed" : "pending",
              lockedAt: null,
              lastError: err?.message || "Unexpected worker exception",
              nextRetryAt: isFinal ? item.nextRetryAt : new Date(Date.now() + backoff),
            },
          }
        );
        if (isFinal) failed++;
        else retried++;
      }

      if (delayMs > 0 && i < batchSize - 1) {
        await sleep(delayMs);
      }
    }
  } finally {
    global.__codifypro_email_queue_running = false;
  }

  return { processed, sent, failed, retried };
}

/**
 * Retrieve aggregate counts, recent queue items, and recent broadcast batches.
 */
export async function getEmailQueueStats() {
  const conn = await connectToDatabase();
  if (!conn) {
    throw new Error("DATABASE_UNAVAILABLE");
  }

  const [pending, processing, sent, failed, recentItems, batches] = await Promise.all([
    EmailQueue.countDocuments({ status: "pending" }),
    EmailQueue.countDocuments({ status: "processing" }),
    EmailQueue.countDocuments({ status: "sent" }),
    EmailQueue.countDocuments({ status: "failed" }),
    EmailQueue.find()
      .sort({ createdAt: -1 })
      .limit(20)
      .select("toEmail toName subject type jobId batchId status attempts maxAttempts simulated lastError sentAt createdAt")
      .lean(),
    EmailQueue.aggregate([
      { $match: { batchId: { $type: "string" } } },
      {
        $group: {
          _id: "$batchId",
          subject: { $first: "$subject" },
          jobId: { $first: "$jobId" },
          total: { $sum: 1 },
          sent: { $sum: { $cond: [{ $eq: ["$status", "sent"] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
          processing: { $sum: { $cond: [{ $eq: ["$status", "processing"] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
          createdAt: { $min: "$createdAt" },
        },
      },
      { $sort: { createdAt: -1 } },
      { $limit: 10 },
    ]),
  ]);

  return {
    stats: {
      pending,
      processing,
      sent,
      failed,
      total: pending + processing + sent + failed,
      running: Boolean(global.__codifypro_email_queue_running),
    },
    recentItems,
    batches,
  };
}

/**
 * Reset failed emails back to pending and kick off processing.
 */
export async function retryFailedEmails(batchId?: string) {
  const conn = await connectToDatabase();
  if (!conn) {
    throw new Error("DATABASE_UNAVAILABLE");
  }

  const filter: any = { status: "failed" };
  if (batchId) filter.batchId = batchId;

  const res = await EmailQueue.updateMany(filter, {
    $set: {
      status: "pending",
      attempts: 0,
      nextRetryAt: new Date(),
      lockedAt: null,
      lastError: "",
    },
  });

  if (res.modifiedCount > 0) {
    setTimeout(() => {
      processEmailQueue({ batchSize: 25, delayMs: 200 }).catch((err) =>
        console.warn("[EmailQueue] Retry drain warning:", err)
      );
    }, 50);
  }

  return { requeuedCount: res.modifiedCount };
}
