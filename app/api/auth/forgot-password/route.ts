import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { UserRepository } from "@/lib/repositories";
import { sendPasswordResetEmail, getAppUrl } from "@/lib/brevo";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email } = body;

    if (!email || typeof email !== "string" || !email.includes("@")) {
      return NextResponse.json(
        { error: "Please provide a valid email address." },
        { status: 400 }
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = await UserRepository.findByEmail(cleanEmail);

    if (user) {
      // Generate a secure single-use reset token valid for 1 hour
      const resetToken = crypto.randomBytes(32).toString("hex");
      const resetExpires = new Date(Date.now() + 60 * 60 * 1000);

      await UserRepository.updateUser(String(user._id), {
        resetPasswordToken: resetToken,
        resetPasswordExpires: resetExpires,
      });

      const appUrl = getAppUrl(req);
      const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;

      const emailResult = await sendPasswordResetEmail(
        user.email,
        resetUrl,
        user.name
      );

      if (!emailResult.success) {
        // Roll back the token so stale tokens don't remain valid
        await UserRepository.updateUser(String(user._id), {
          resetPasswordToken: null,
          resetPasswordExpires: null,
        });
        console.error("[FORGOT PASSWORD] Brevo email failed:", emailResult.error);
        return NextResponse.json(
          { error: "Failed to send password reset email. Please try again later." },
          { status: 500 }
        );
      }
    }

    // Always respond with success to prevent user email enumeration
    return NextResponse.json({
      success: true,
      message:
        "If your email is registered on CodifyPro, a password reset link has been sent to your inbox. The link expires in 1 hour.",
    });
  } catch (err: any) {
    console.error("[FORGOT PASSWORD ERROR]", err);
    return NextResponse.json(
      { error: "Failed to process password request. Please try again later." },
      { status: 500 }
    );
  }
}
