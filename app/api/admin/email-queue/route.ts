import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { JobRepository } from "@/lib/repositories";
import { getAppUrl } from "@/lib/brevo";
import {
  getEmailQueueStats,
  processEmailQueue,
  retryFailedEmails,
  enqueueJobBroadcast,
} from "@/lib/email-queue";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getSessionUser();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }

    const data = await getEmailQueueStats();
    return NextResponse.json({ success: true, ...data });
  } catch (error: any) {
    console.error("[EmailQueue GET] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load email queue stats" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionUser();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }

    const body = await req.json();
    const { action, batchId, jobId, audience } = body || {};

    if (action === "process") {
      const result = await processEmailQueue({ batchSize: 30, delayMs: 200 });
      return NextResponse.json({ success: true, action: "process", result });
    }

    if (action === "retry_failed") {
      const result = await retryFailedEmails(batchId);
      return NextResponse.json({ success: true, action: "retry_failed", result });
    }

    if (action === "broadcast_job") {
      if (!jobId) {
        return NextResponse.json({ error: "jobId is required" }, { status: 400 });
      }
      const job = await JobRepository.findById(String(jobId));
      if (!job) {
        return NextResponse.json({ error: "Job not found" }, { status: 404 });
      }
      const result = await enqueueJobBroadcast(job, {
        appUrl: getAppUrl(req),
        audience: audience === "seekers" ? "seekers" : "all",
      });
      return NextResponse.json({ success: true, action: "broadcast_job", result });
    }

    return NextResponse.json(
      { error: "Invalid action. Expected 'process', 'retry_failed', or 'broadcast_job'." },
      { status: 400 }
    );
  } catch (error: any) {
    console.error("[EmailQueue POST] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to perform email queue action" },
      { status: 500 }
    );
  }
}
