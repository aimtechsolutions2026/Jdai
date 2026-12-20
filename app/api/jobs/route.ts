import { NextRequest, NextResponse } from "next/server";
import { JobRepository } from "@/lib/repositories";
import { getSessionUser } from "@/lib/auth";
import { JobCreateSchema } from "@/lib/zod-schemas";
import { notifyMatchingSeekersOfJob } from "@/lib/notifications";
import { enqueueJobBroadcast } from "@/lib/email-queue";
import { getAppUrl } from "@/lib/brevo";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || undefined;
    const location = searchParams.get("location") || undefined;
    const city = searchParams.get("city") || undefined;
    const jobType = searchParams.get("jobType") || undefined;
    const role = searchParams.get("role") || undefined;
    const salaryMin = searchParams.get("salaryMin")
      ? Number(searchParams.get("salaryMin"))
      : undefined;
    const experienceMin = searchParams.get("experienceMin")
      ? Number(searchParams.get("experienceMin"))
      : undefined;

    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const page = pageParam ? Math.max(1, Number(pageParam)) : 1;
    const limit = limitParam ? Math.max(1, Math.min(50, Number(limitParam))) : 10;

    const { jobs, totalCount, totalPages, hasMore } = await JobRepository.findManyPaginated({
      search,
      location,
      city,
      jobType,
      role,
      salaryMin,
      experienceMin,
      status: "published",
      page,
      limit,
    });

    // Exclude applyUrl from jobs list response so unauthenticated viewers and list endpoints do not expose direct apply links
    const sanitizedJobs = (jobs || []).map((job: any) => {
      const jobObj = job.toObject ? job.toObject() : { ...job };
      delete jobObj.applyUrl;
      return jobObj;
    });

    return NextResponse.json(
      {
        success: true,
        count: totalCount,
        page,
        limit,
        totalPages,
        hasMore,
        jobs: sanitizedJobs,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch jobs" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionUser();
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }

    const body = await req.json();
    const {
      notifyAllUsers = false,
      emailAudience = "all",
      ...jobData
    } = body || {};

    let normalizedCity = jobData.city ? String(jobData.city).trim() : "";
    if (normalizedCity) {
      normalizedCity = normalizedCity
        .split(" ")
        .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ""))
        .join(" ");
    }

    const newJob = await JobRepository.create({
      ...jobData,
      city: normalizedCity,
      postedAt: new Date(),
      status: jobData.status || "published",
    });

    // Event Trigger: In-app notifications for active seekers
    let emailQueue: { queued: boolean; batchId?: string; queuedCount?: number; audience?: string; error?: string } = {
      queued: false,
    };

    if (newJob.status === "published") {
      notifyMatchingSeekersOfJob(newJob).catch((err) =>
        console.warn("Failed to notify seekers of new job:", err)
      );

      // Optional persistent email broadcast queue requested by admin
      if (notifyAllUsers) {
        try {
          const queueResult = await enqueueJobBroadcast(newJob, {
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
          console.error("[Jobs POST] Failed to enqueue job broadcast:", queueErr);
          emailQueue = {
            queued: false,
            error: queueErr?.message || "Failed to enqueue email broadcast",
          };
        }
      }
    }

    return NextResponse.json({ success: true, job: newJob, emailQueue });
  } catch (error) {
    return NextResponse.json({ error: "Failed to create job" }, { status: 500 });
  }
}

