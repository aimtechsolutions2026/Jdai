import { formatSalaryRange } from "./utils";

/**
 * Brevo (formerly Sendinblue) Transactional SMTP Email Service
 * Uses Brevo REST SMTP API v3 (https://api.brevo.com/v3/smtp/email)
 * for high reliability in serverless and containerized runtimes.
 */

export interface SendEmailOptions {
  toEmail: string;
  name?: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  simulated?: boolean;
  error?: string;
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getAppUrl(req?: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const origin = req?.headers?.get("origin")?.trim();
  const base = configured || origin || "http://localhost:3000";
  return base.replace(/\/+$/, "");
}

function buildEmailLayout(params: {
  title: string;
  heading: string;
  bodyHtml: string;
  footerHtml?: string;
}): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(params.title)}</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b; }
      .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
      .logo { font-size: 20px; font-weight: 900; color: #2563eb; margin-bottom: 24px; }
      .heading { font-size: 22px; font-weight: 800; color: #0f172a; margin-bottom: 12px; }
      .text { font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 16px 0; }
      .btn { display: inline-block; background-color: #2563eb; color: #ffffff !important; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 10px; margin: 8px 0 20px 0; }
      .code-box { background-color: #f1f5f9; border: 1px dashed #cbd5e1; padding: 16px; border-radius: 12px; font-size: 22px; font-weight: 800; font-family: monospace; letter-spacing: 2px; text-align: center; color: #2563eb; margin: 20px 0; }
      .info-box { background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; font-size: 13px; color: #334155; margin: 16px 0; line-height: 1.6; }
      .footer { font-size: 12px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 16px; margin-top: 24px; line-height: 1.5; }
      .break-link { word-break: break-all; color: #2563eb; font-size: 12px; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="logo">CodifyPro</div>
      <div class="heading">${escapeHtml(params.heading)}</div>
      ${params.bodyHtml}
      <div class="footer">
        ${params.footerHtml || "<p>This is an automated message from CodifyPro. Please do not reply directly to this email.</p>"}
      </div>
    </div>
  </body>
</html>`;
}

export async function sendBrevoEmail(options: SendEmailOptions): Promise<SendEmailResult> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim() || "support@codifypro.com";
  const senderName = process.env.BREVO_SENDER_NAME?.trim() || "CodifyPro";

  if (!options.toEmail || !options.toEmail.includes("@")) {
    return { success: false, error: "Invalid recipient email address" };
  }

  // If no API key configured, simulate sending in development/testing
  if (!apiKey) {
    console.log("--------------------------------------------------");
    console.log("[BREVO SMTP SIMULATION — BREVO_API_KEY not set]");
    console.log(`To: ${options.toEmail} (${options.name || "User"})`);
    console.log(`From: ${senderName} <${senderEmail}>`);
    console.log(`Subject: ${options.subject}`);
    console.log(`Content:\n${options.textContent || options.htmlContent}`);
    console.log("--------------------------------------------------");
    return { success: true, simulated: true };
  }

  try {
    const payload = {
      sender: {
        name: senderName,
        email: senderEmail,
      },
      to: [
        {
          email: options.toEmail,
          name: options.name || options.toEmail.split("@")[0],
        },
      ],
      subject: options.subject,
      htmlContent: options.htmlContent,
      textContent: options.textContent,
    };

    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const rawText = await res.text();
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = { message: rawText };
    }

    if (!res.ok) {
      console.error("[BREVO ERROR]", res.status, data);
      return {
        success: false,
        error: data?.message || `Brevo SMTP API returned status ${res.status}`,
      };
    }

    return { success: true, messageId: data.messageId };
  } catch (err: any) {
    console.error("[BREVO EXCEPTION]", err);
    return {
      success: false,
      error: err?.message || "Network exception while contacting Brevo API",
    };
  }
}

/**
 * 1. Welcome email sent after signup.
 */
export async function sendWelcomeEmail(
  toEmail: string,
  name: string,
  role: string,
  appUrl: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const safeName = escapeHtml(recipientName);
  const safeRole = escapeHtml(role);
  const targetPath = role === "recruiter" ? "/recruiter/dashboard" : role === "admin" ? "/admin" : "/dashboard";
  const dashboardUrl = `${appUrl.replace(/\/+$/, "")}${targetPath}`;
  const safeUrl = escapeHtml(dashboardUrl);

  const htmlContent = buildEmailLayout({
    title: "Welcome to CodifyPro",
    heading: `Welcome to CodifyPro, ${recipientName}!`,
    bodyHtml: `
      <p class="text">Hi ${safeName},</p>
      <p class="text">Your CodifyPro account has been created successfully as a <strong>${safeRole}</strong>.</p>
      <p class="text">You can now explore your dashboard, update your profile, and get started right away.</p>
      <a href="${safeUrl}" class="btn" target="_blank">Open Your Dashboard</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nWelcome to CodifyPro! Your account has been created as a ${role}.\n\nOpen your dashboard: ${dashboardUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: "Welcome to CodifyPro!",
    htmlContent,
    textContent,
  });
}

/**
 * 2. Security alert email sent on user login.
 */
export async function sendLoginAlertEmail(
  toEmail: string,
  name: string,
  appUrl: string,
  meta?: { ip?: string; userAgent?: string; timestamp?: string }
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const safeName = escapeHtml(recipientName);
  const timeStr = meta?.timestamp || new Date().toUTCString();
  const ipStr = meta?.ip || "Unknown";
  const deviceStr = meta?.userAgent ? meta.userAgent.slice(0, 120) : "Unknown browser/device";
  const resetUrl = `${appUrl.replace(/\/+$/, "")}/forgot-password`;

  const htmlContent = buildEmailLayout({
    title: "New Sign-In to Your CodifyPro Account",
    heading: "New Sign-In Detected",
    bodyHtml: `
      <p class="text">Hi ${safeName},</p>
      <p class="text">We detected a new sign-in to your CodifyPro account.</p>
      <div class="info-box">
        <div><strong>Time:</strong> ${escapeHtml(timeStr)}</div>
        <div><strong>IP Address:</strong> ${escapeHtml(ipStr)}</div>
        <div><strong>Device:</strong> ${escapeHtml(deviceStr)}</div>
      </div>
      <p class="text">If this was you, no action is needed. If you do not recognize this activity, please reset your password immediately:</p>
      <a href="${escapeHtml(resetUrl)}" class="btn" target="_blank">Secure My Account</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nA new sign-in to your CodifyPro account was detected.\nTime: ${timeStr}\nIP: ${ipStr}\nDevice: ${deviceStr}\n\nIf this wasn't you, reset your password immediately: ${resetUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: "New sign-in to your CodifyPro account",
    htmlContent,
    textContent,
  });
}

/**
 * 3. Password reset link email (used by /api/auth/forgot-password).
 */
export async function sendPasswordResetEmail(
  toEmail: string,
  resetUrl: string,
  name?: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const safeName = escapeHtml(recipientName);
  const safeResetUrl = escapeHtml(resetUrl);

  const htmlContent = buildEmailLayout({
    title: "Reset Your Password",
    heading: "Reset your password",
    bodyHtml: `
      <p class="text">Hi ${safeName},</p>
      <p class="text">We received a request to reset your password for your CodifyPro account. Click the button below to set a new password:</p>
      <a href="${safeResetUrl}" class="btn" target="_blank">Reset Password</a>
      <p class="text">This link is valid for <strong>1 hour</strong>. If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.</p>
    `,
    footerHtml: `
      <p>If the button doesn't work, copy and paste this link into your browser:</p>
      <p class="break-link">${safeResetUrl}</p>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nWe received a request to reset your password for your CodifyPro account.\nClick the following link to set a new password:\n${resetUrl}\n\nThis link is valid for 1 hour. If you did not request this, you can safely ignore this email.\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: "Reset your CodifyPro password",
    htmlContent,
    textContent,
  });
}

/**
 * 4. Confirmation email sent after resetting password via token link.
 */
export async function sendPasswordResetSuccessEmail(
  toEmail: string,
  name: string,
  appUrl: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const safeName = escapeHtml(recipientName);
  const loginUrl = `${appUrl.replace(/\/+$/, "")}/login`;

  const htmlContent = buildEmailLayout({
    title: "Your Password Has Been Reset",
    heading: "Password Reset Successful",
    bodyHtml: `
      <p class="text">Hi ${safeName},</p>
      <p class="text">Your CodifyPro account password was successfully reset on <strong>${escapeHtml(new Date().toUTCString())}</strong>.</p>
      <p class="text">You can now sign in with your new password.</p>
      <a href="${escapeHtml(loginUrl)}" class="btn" target="_blank">Sign In to CodifyPro</a>
      <p class="text">If you did not perform this reset, please contact support immediately.</p>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nYour CodifyPro password has been reset successfully.\nSign in: ${loginUrl}\n\nIf you did not perform this action, please contact support immediately.\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: "Your CodifyPro password was reset",
    htmlContent,
    textContent,
  });
}

/**
 * 5. Confirmation email sent after changing password in settings.
 */
export async function sendPasswordChangedEmail(
  toEmail: string,
  name: string,
  appUrl: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const safeName = escapeHtml(recipientName);
  const resetUrl = `${appUrl.replace(/\/+$/, "")}/forgot-password`;

  const htmlContent = buildEmailLayout({
    title: "Your CodifyPro Password Was Changed",
    heading: "Password Changed",
    bodyHtml: `
      <p class="text">Hi ${safeName},</p>
      <p class="text">Your CodifyPro account password was updated on <strong>${escapeHtml(new Date().toUTCString())}</strong>.</p>
      <p class="text">If you did not make this change, please reset your password immediately to secure your account:</p>
      <a href="${escapeHtml(resetUrl)}" class="btn" target="_blank">Reset Password</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nYour CodifyPro account password was changed.\nIf you did not make this change, reset your password immediately: ${resetUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: "Your CodifyPro password was changed",
    htmlContent,
    textContent,
  });
}

/**
 * 6a. Account status / deletion request confirmation email to user.
 */
export async function sendAccountStatusEmail(
  toEmail: string,
  name: string,
  action: "activated" | "deactivated" | "deletion_requested" | "deletion_cancelled",
  appUrl: string,
  reason?: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const safeName = escapeHtml(recipientName);
  const settingsUrl = `${appUrl.replace(/\/+$/, "")}/settings`;

  const copyMap = {
    activated: {
      subject: "Your CodifyPro account has been activated",
      heading: "Account Activated",
      message: "Your CodifyPro account is now active again. You can continue applying to jobs and managing your profile.",
    },
    deactivated: {
      subject: "Your CodifyPro account has been deactivated",
      heading: "Account Deactivated",
      message: "Your CodifyPro account has been deactivated. You can reactivate it anytime from your account settings.",
    },
    deletion_requested: {
      subject: "CodifyPro account deletion scheduled",
      heading: "Account Deletion Scheduled",
      message: "Your account and associated data are scheduled for permanent deletion in 7 days. You can cancel this request anytime before then from your settings.",
    },
    deletion_cancelled: {
      subject: "CodifyPro account deletion cancelled",
      heading: "Deletion Request Cancelled",
      message: "Your account deletion request has been cancelled. Your CodifyPro account remains active and intact.",
    },
  };

  const copy = copyMap[action];
  const reasonBlock =
    action === "deletion_requested" && reason
      ? `<div class="info-box"><strong>Reason provided:</strong> ${escapeHtml(reason)}</div>`
      : "";

  const htmlContent = buildEmailLayout({
    title: copy.subject,
    heading: copy.heading,
    bodyHtml: `
      <p class="text">Hi ${safeName},</p>
      <p class="text">${escapeHtml(copy.message)}</p>
      ${reasonBlock}
      <a href="${escapeHtml(settingsUrl)}" class="btn" target="_blank">Manage Account Settings</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\n${copy.message}${reason ? `\nReason: ${reason}` : ""}\n\nManage settings: ${settingsUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: copy.subject,
    htmlContent,
    textContent,
  });
}

/**
 * 6b. Admin alert when a user requests account deletion.
 */
export async function sendAdminDeletionRequestEmail(
  adminEmail: string,
  adminName: string,
  userEmail: string,
  userName: string,
  reason: string,
  appUrl: string
): Promise<SendEmailResult> {
  const safeAdmin = escapeHtml(adminName || "Admin");
  const adminUsersUrl = `${appUrl.replace(/\/+$/, "")}/admin/users`;

  const htmlContent = buildEmailLayout({
    title: "User Account Deletion Request",
    heading: "Account Deletion Requested",
    bodyHtml: `
      <p class="text">Hi ${safeAdmin},</p>
      <p class="text">A user has requested permanent deletion of their CodifyPro account (scheduled in 7 days).</p>
      <div class="info-box">
        <div><strong>User:</strong> ${escapeHtml(userName)}</div>
        <div><strong>Email:</strong> ${escapeHtml(userEmail)}</div>
        <div><strong>Reason:</strong> ${escapeHtml(reason || "Not specified")}</div>
      </div>
      <a href="${escapeHtml(adminUsersUrl)}" class="btn" target="_blank">Review in Admin Panel</a>
    `,
  });

  const textContent = `Hi ${adminName || "Admin"},\n\nAccount deletion requested by ${userName} (${userEmail}).\nReason: ${reason || "Not specified"}\nReview: ${adminUsersUrl}`;

  return sendBrevoEmail({
    toEmail: adminEmail,
    name: adminName || "Admin",
    subject: `Deletion request: ${userEmail}`,
    htmlContent,
    textContent,
  });
}

/**
 * 7a. Confirmation email sent to candidate when applying to a job.
 */
export async function sendApplicationSubmittedEmail(
  toEmail: string,
  name: string,
  roleTitle: string,
  companyName: string,
  appUrl: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const appsUrl = `${appUrl.replace(/\/+$/, "")}/applications`;

  const htmlContent = buildEmailLayout({
    title: `Application Submitted: ${roleTitle}`,
    heading: "Application Submitted!",
    bodyHtml: `
      <p class="text">Hi ${escapeHtml(recipientName)},</p>
      <p class="text">Your application for <strong>${escapeHtml(roleTitle)}</strong> at <strong>${escapeHtml(companyName)}</strong> has been submitted successfully.</p>
      <p class="text">You can track its status anytime in your applications dashboard.</p>
      <a href="${escapeHtml(appsUrl)}" class="btn" target="_blank">View My Applications</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nYour application for ${roleTitle} at ${companyName} has been submitted.\nTrack status: ${appsUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: `Application submitted: ${roleTitle} at ${companyName}`,
    htmlContent,
    textContent,
  });
}

/**
 * 7b. Alert email sent to recruiters/admins on new job application.
 */
export async function sendNewApplicantAlertEmail(
  staffEmail: string,
  staffName: string,
  candidateName: string,
  roleTitle: string,
  companyName: string,
  appUrl: string
): Promise<SendEmailResult> {
  const recipientName = staffName || "Recruiter";
  const searchUrl = `${appUrl.replace(/\/+$/, "")}/recruiter/search`;

  const htmlContent = buildEmailLayout({
    title: `New Applicant for ${roleTitle}`,
    heading: "New Job Application",
    bodyHtml: `
      <p class="text">Hi ${escapeHtml(recipientName)},</p>
      <p class="text"><strong>${escapeHtml(candidateName)}</strong> just applied for <strong>${escapeHtml(roleTitle)}</strong> at <strong>${escapeHtml(companyName)}</strong>.</p>
      <a href="${escapeHtml(searchUrl)}" class="btn" target="_blank">Review Candidate</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\n${candidateName} applied for ${roleTitle} at ${companyName}.\nReview candidate: ${searchUrl}`;

  return sendBrevoEmail({
    toEmail: staffEmail,
    name: recipientName,
    subject: `New applicant: ${candidateName} — ${roleTitle}`,
    htmlContent,
    textContent,
  });
}

/**
 * 7c. Status update email sent to candidate when recruiter/admin updates application status.
 */
export async function sendApplicationStatusEmail(
  toEmail: string,
  name: string,
  roleTitle: string,
  companyName: string,
  status: string,
  appUrl: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";
  const appsUrl = `${appUrl.replace(/\/+$/, "")}/applications`;

  let heading = "Application Status Update";
  let bodyMsg = `Your application status for ${roleTitle} at ${companyName} has been updated to: ${status}.`;
  let subject = `Update on your application: ${roleTitle} at ${companyName}`;

  if (status === "shortlisted") {
    heading = "You've Been Shortlisted!";
    bodyMsg = `Congratulations! Your application for ${roleTitle} at ${companyName} has been shortlisted.`;
    subject = `Shortlisted: ${roleTitle} at ${companyName}`;
  } else if (status === "viewed") {
    heading = "Application Viewed";
    bodyMsg = `The hiring team at ${companyName} has reviewed your application for ${roleTitle}.`;
    subject = `Your application for ${roleTitle} was viewed`;
  }

  const htmlContent = buildEmailLayout({
    title: subject,
    heading,
    bodyHtml: `
      <p class="text">Hi ${escapeHtml(recipientName)},</p>
      <p class="text">${escapeHtml(bodyMsg)}</p>
      <a href="${escapeHtml(appsUrl)}" class="btn" target="_blank">View Application Status</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\n${bodyMsg}\nView details: ${appsUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject,
    htmlContent,
    textContent,
  });
}

/**
 * 7d. Job match notification email sent to seekers when a new job is published.
 */
export async function sendJobMatchEmail(
  toEmail: string,
  name: string,
  roleTitle: string,
  companyName: string,
  location: string,
  jobUrl: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";

  const htmlContent = buildEmailLayout({
    title: `New Job Match: ${roleTitle}`,
    heading: `New Position: ${roleTitle}`,
    bodyHtml: `
      <p class="text">Hi ${escapeHtml(recipientName)},</p>
      <p class="text"><strong>${escapeHtml(companyName)}</strong> is hiring for <strong>${escapeHtml(roleTitle)}</strong> in <strong>${escapeHtml(location)}</strong>.</p>
      <p class="text">Check out the requirements and apply with 1-click Easy Apply on CodifyPro.</p>
      <a href="${escapeHtml(jobUrl)}" class="btn" target="_blank">View Job &amp; Apply</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nNew job match: ${roleTitle} at ${companyName} (${location}).\nView and apply: ${jobUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: `New Job Match: ${roleTitle} at ${companyName}`,
    htmlContent,
    textContent,
  });
}

/**
 * Build a rich, professional job broadcast email payload (used by the persistent EmailQueue).
 */
export function buildJobAlertEmail(params: {
  recipientName: string;
  job: any;
  jobUrl: string;
}): { subject: string; htmlContent: string; textContent: string } {
  const { recipientName, job, jobUrl } = params;
  const roleTitle = String(job?.role || "New Opportunity");
  const companyName = String(job?.companyName || "Leading Tech Company");
  const location = String(job?.location || "Remote");
  const jobType = String(job?.jobType || "full-time");
  const salaryText = job?.salaryRange ? formatSalaryRange(job.salaryRange) : "";
  const skills: string[] = Array.isArray(job?.skills) ? job.skills.slice(0, 6) : [];
  const expMin = job?.experienceRequired?.min;
  const expMax = job?.experienceRequired?.max;
  const expText =
    typeof expMin === "number" && typeof expMax === "number" && (expMin > 0 || expMax > 0)
      ? `${expMin}–${expMax} yrs`
      : "";

  const safeSkillsHtml =
    skills.length > 0
      ? `<div style="margin: 12px 0 4px 0;">${skills
          .map(
            (s) =>
              `<span style="display:inline-block;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;border-radius:999px;padding:3px 10px;font-size:11px;font-weight:700;margin:0 6px 6px 0;">${escapeHtml(String(s))}</span>`
          )
          .join("")}</div>`
      : "";

  const subject = `New Job Alert: ${roleTitle} at ${companyName}`;
  const htmlContent = buildEmailLayout({
    title: subject,
    heading: `New Opening: ${roleTitle}`,
    bodyHtml: `
      <p class="text">Hi ${escapeHtml(recipientName || "there")},</p>
      <p class="text">A new role was just published on CodifyPro that may be a great fit for you:</p>
      <div class="info-box">
        <div style="font-size:16px;font-weight:800;color:#0f172a;margin-bottom:4px;">${escapeHtml(roleTitle)}</div>
        <div style="font-weight:700;color:#2563eb;margin-bottom:8px;">${escapeHtml(companyName)}</div>
        <div><strong>Location:</strong> ${escapeHtml(location)}</div>
        <div><strong>Type:</strong> ${escapeHtml(jobType.charAt(0).toUpperCase() + jobType.slice(1))}</div>
        ${salaryText ? `<div><strong>Compensation:</strong> ${escapeHtml(salaryText)}</div>` : ""}
        ${expText ? `<div><strong>Experience:</strong> ${escapeHtml(expText)}</div>` : ""}
        ${safeSkillsHtml}
      </div>
      <a href="${escapeHtml(jobUrl)}" class="btn" target="_blank">View Job &amp; Apply</a>
      <p class="text" style="font-size:12px;color:#64748b;">Sign in to apply with 1-Click Easy Apply or inspect full job requirements.</p>
    `,
    footerHtml: `<p>You are receiving this email because you have an active CodifyPro account. If the button doesn't work, open: <span class="break-link">${escapeHtml(jobUrl)}</span></p>`,
  });

  const textLines = [
    `Hi ${recipientName || "there"},`,
    ``,
    `A new job was just posted on CodifyPro:`,
    `${roleTitle} at ${companyName}`,
    `Location: ${location} | Type: ${jobType}`,
    salaryText ? `Compensation: ${salaryText}` : "",
    expText ? `Experience: ${expText}` : "",
    skills.length ? `Skills: ${skills.join(", ")}` : "",
    ``,
    `View and apply: ${jobUrl}`,
    ``,
    `— Team CodifyPro`,
  ].filter(Boolean);

  return {
    subject,
    htmlContent,
    textContent: textLines.join("\n"),
  };
}

/**
 * Legacy helper kept for backwards compatibility (prefer sendPasswordResetEmail).
 */
export async function sendNewPasswordEmail(
  toEmail: string,
  newPassword: string,
  loginUrl: string,
  name?: string
): Promise<SendEmailResult> {
  const recipientName = name || toEmail.split("@")[0] || "there";

  const htmlContent = buildEmailLayout({
    title: "Your New CodifyPro Login Password",
    heading: "Your New Account Password",
    bodyHtml: `
      <p class="text">Hi ${escapeHtml(recipientName)},</p>
      <p class="text">We received a request to recover your password. Here is your new login password:</p>
      <div class="code-box">${escapeHtml(newPassword)}</div>
      <p class="text">You can now use this password to sign in immediately. For your security, please change your password after logging in.</p>
      <a href="${escapeHtml(loginUrl)}" class="btn" target="_blank">Sign In to CodifyPro</a>
    `,
  });

  const textContent = `Hi ${recipientName},\n\nWe received a request to recover your password. Here is your new login password:\n\n${newPassword}\n\nSign in: ${loginUrl}\n\n— Team CodifyPro`;

  return sendBrevoEmail({
    toEmail,
    name: recipientName,
    subject: "Your New CodifyPro Login Password",
    htmlContent,
    textContent,
  });
}
