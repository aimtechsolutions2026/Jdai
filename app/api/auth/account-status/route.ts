import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { UserRepository } from "@/lib/repositories";
import {
  sendAccountStatusEmail,
  sendAdminDeletionRequestEmail,
  getAppUrl,
} from "@/lib/brevo";

export async function PUT(req: NextRequest) {
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { isActive } = body;

    if (typeof isActive !== "boolean") {
      return NextResponse.json(
        { error: "Invalid account status value. Expected boolean." },
        { status: 400 }
      );
    }

    const updated = await UserRepository.updateUser(session.userId, { isActive });
    if (!updated) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    // Send status change confirmation email via Brevo SMTP (non-blocking)
    sendAccountStatusEmail(
      updated.email,
      updated.name,
      isActive ? "activated" : "deactivated",
      getAppUrl(req)
    ).catch((err) => console.warn("[AccountStatus] Failed to send status email:", err));

    return NextResponse.json({
      success: true,
      isActive: updated.isActive,
      message: isActive ? "Account activated successfully." : "Account deactivated successfully.",
    });
  } catch (err: any) {
    console.error("[ACCOUNT STATUS ERROR]", err);
    return NextResponse.json({ error: "Failed to update account status." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { action, reason } = body;

    if (action === "request_deletion") {
      const updated = await UserRepository.updateUser(session.userId, {
        deletionRequested: true,
        deletionRequestedAt: new Date(),
        deletionReason: reason?.trim() || "User requested account deletion via dashboard.",
      });

      if (!updated) {
        return NextResponse.json({ error: "User not found." }, { status: 404 });
      }

      const appUrl = getAppUrl(req);
      const deletionReason = reason?.trim() || "User requested account deletion via dashboard.";

      // Notify user (non-blocking)
      sendAccountStatusEmail(
        updated.email,
        updated.name,
        "deletion_requested",
        appUrl,
        deletionReason
      ).catch((err) => console.warn("[AccountStatus] Failed to send deletion email to user:", err));

      // Notify all admins (non-blocking)
      UserRepository.getAllUsers()
        .then((users: any[]) => {
          const admins = (users || []).filter((u: any) => u.role === "admin" && u.email);
          for (const admin of admins.slice(0, 10)) {
            sendAdminDeletionRequestEmail(
              admin.email,
              admin.name || "Admin",
              updated.email,
              updated.name,
              deletionReason,
              appUrl
            ).catch((err) => console.warn("[AccountStatus] Failed to notify admin:", err));
          }
        })
        .catch((err) => console.warn("[AccountStatus] Failed to look up admins for alert:", err));

      return NextResponse.json({
        success: true,
        deletionRequested: true,
        deletionRequestedAt: updated.deletionRequestedAt,
        message:
          "Account deletion scheduled. Your account and all associated data will be permanently deleted after 7 days. You can cancel this request at any time before then.",
      });
    }

    if (action === "cancel_deletion") {
      const updated = await UserRepository.updateUser(session.userId, {
        deletionRequested: false,
        deletionRequestedAt: null,
        deletionReason: "",
      });

      if (updated) {
        sendAccountStatusEmail(
          updated.email,
          updated.name,
          "deletion_cancelled",
          getAppUrl(req)
        ).catch((err) => console.warn("[AccountStatus] Failed to send cancellation email:", err));
      }

      return NextResponse.json({
        success: true,
        deletionRequested: false,
        message: "Account deletion request has been cancelled.",
      });
    }

    return NextResponse.json({ error: "Invalid action. Expected 'request_deletion' or 'cancel_deletion'." }, { status: 400 });
  } catch (err: any) {
    console.error("[DELETION REQUEST ERROR]", err);
    return NextResponse.json({ error: "Failed to process account deletion request." }, { status: 500 });
  }
}

