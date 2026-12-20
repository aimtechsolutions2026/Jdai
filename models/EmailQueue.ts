import mongoose, { Schema, Document, Model } from "mongoose";

export type EmailQueueStatus = "pending" | "processing" | "sent" | "failed";
export type EmailQueueType = "job_broadcast" | "job_match" | "auth" | "application" | "system";

export interface IEmailQueue extends Document {
  _id: mongoose.Types.ObjectId;
  toEmail: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
  type: EmailQueueType;
  jobId?: string;
  batchId?: string;
  status: EmailQueueStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: Date;
  lockedAt?: Date | null;
  messageId?: string;
  simulated?: boolean;
  lastError?: string;
  sentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const EmailQueueSchema = new Schema<IEmailQueue>(
  {
    toEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    toName: {
      type: String,
      default: "",
      trim: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
    },
    htmlContent: {
      type: String,
      required: true,
    },
    textContent: {
      type: String,
      default: "",
    },
    type: {
      type: String,
      enum: ["job_broadcast", "job_match", "auth", "application", "system"],
      default: "job_broadcast",
      index: true,
    },
    jobId: {
      type: String,
      index: true,
    },
    batchId: {
      type: String,
      index: true,
    },
    status: {
      type: String,
      enum: ["pending", "processing", "sent", "failed"],
      default: "pending",
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    nextRetryAt: {
      type: Date,
      default: () => new Date(),
      index: true,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    messageId: {
      type: String,
      default: "",
    },
    simulated: {
      type: Boolean,
      default: false,
    },
    lastError: {
      type: String,
      default: "",
    },
    sentAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Fast lookup for due pending emails
EmailQueueSchema.index({ status: 1, nextRetryAt: 1 });
// Prevent duplicate sends to the same email within one broadcast batch
EmailQueueSchema.index(
  { batchId: 1, toEmail: 1 },
  { unique: true, partialFilterExpression: { batchId: { $type: "string" } } }
);

export const EmailQueue: Model<IEmailQueue> =
  mongoose.models.EmailQueue || mongoose.model<IEmailQueue>("EmailQueue", EmailQueueSchema);
