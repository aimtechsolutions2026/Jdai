import { NextRequest, NextResponse } from "next/server";
import { JobRepository } from "@/lib/repositories";
import { getSessionUser } from "@/lib/auth";
import { enqueueJobBroadcast } from "@/lib/email-queue";
import { getAppUrl } from "@/lib/brevo";

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const job = await JobRepository.findById(params.id);
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    const session = await getSessionUser(req);
    const jobData = job.toObject ? job.toObject() : { ...job };

    // If user is not logged in, omit the apply link
    if (!session) {
      delete jobData.applyUrl;
    }

    return NextResponse.json(
      { success: true, job: jobData },
      {
        headers: {
          "Cache-Control": session
            ? "private, no-cache, no-store"
            : "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch job" }, { status: 500 });
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getSessionUser();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }

    const body = await req.json();
    const {
      notifyAllUsers = false,
      emailAudience = "all",
      ...jobUpdates
    } = body || {};

    if (jobUpdates.city !== undefined) {
      let normalizedCity = jobUpdates.city ? String(jobUpdates.city).trim() : "";
      if (normalizedCity) {
        normalizedCity = normalizedCity
          .split(" ")
          .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ""))
          .join(" ");
      }
      jobUpdates.city = normalizedCity;
    }

    const updated = await JobRepository.update(params.id, jobUpdates);
    let emailQueue: { queued: boolean; batchId?: string; queuedCount?: number; audience?: string; error?: string } = {
      queued: false,
    };

    if (updated && updated.status === "published" && notifyAllUsers) {
      try {
        const queueResult = await enqueueJobBroadcast(updated, {
          appUrl: getAppUrl(req),
          audience: emailAudience === "seekers" ? "seekers" : "all",
        });
        emailQueue = {
          queued: true,
          batchId: queueResult.batchId,
          queuedCount: queueResult.queuedCount,
          audience: queueResult.audience,
        };
      } catch (queueErr: any) {
        console.error("[Jobs PUT] Failed to enqueue job broadcast:", queueErr);
        emailQueue = {
          queued: false,
          error: queueErr?.message || "Failed to enqueue email broadcast",
        };
      }
    }

    return NextResponse.json({ success: true, job: updated, emailQueue });
  } catch (error) {
    return NextResponse.json({ error: "Failed to update job" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getSessionUser();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }

    await JobRepository.delete(params.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to delete job" }, { status: 500 });
  }
}

