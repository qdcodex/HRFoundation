/**
 * Adds news posts (with their featured images) from scripts/content/news-launch-posts.json.
 * Posts that already exist (same slug) are left untouched. New posts are saved as drafts
 * for review in Admin → News, unless --publish is passed.
 *
 *   npx tsx --conditions=react-server scripts/add-news-posts.ts [--publish]          (local)
 *   npx tsx --conditions=react-server scripts/add-news-posts.ts [--publish] --live   (production)
 */
import "./load-env";
import { readFileSync } from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { audit } from "@/lib/audit";
import { connectDb } from "@/lib/db/connect";
import { AdminUser } from "@/lib/db/models/auth";
import { Media, NewsArticle } from "@/lib/db/models/content";
import { putFile } from "@/lib/storage";

type Post = {
  slug: string;
  image: string;
  imageAlt: string;
  category: "Announcement" | "News" | "Notice";
  title: string;
  seoTitle: string;
  seoDescription: string;
  summary: string;
  body: string;
};

const dir = path.join(process.cwd(), "scripts/content");
const publish = process.argv.includes("--publish");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function main() {
  await connectDb();
  const owner = await AdminUser.findOne({}).sort({ createdAt: 1 }).select("_id name").lean();
  if (!owner) throw new Error("No admin user found to record as the uploader.");
  const posts: Post[] = JSON.parse(readFileSync(path.join(dir, "news-launch-posts.json"), "utf8"));
  const log: string[] = [];

  for (const p of posts) {
    if (await NewsArticle.exists({ slug: p.slug })) {
      log.push(`skipped (exists): ${p.slug}`);
      continue;
    }
    const bytes = readFileSync(path.join(dir, "images", p.image));
    const fileId = await putFile("public_files", { bytes, filename: p.image, mime: "image/jpeg" });
    const media = await new Media({ fileId, filename: p.image, mime: "image/jpeg", size: bytes.length, alt: p.imageAlt, uploadedBy: owner._id, uploadedByName: owner.name }).save();
    await NewsArticle.create({
      slug: p.slug,
      title: p.title,
      summary: p.summary,
      body: p.body,
      category: p.category,
      featuredImageId: media._id,
      publishDate: today,
      seoTitle: p.seoTitle,
      seoDescription: p.seoDescription,
      status: publish ? "published" : "draft",
      updatedBy: owner._id,
    });
    log.push(`${publish ? "published" : "draft"}: /news/${p.slug}`);
  }

  await audit({ id: null, name: "System (news posts import)" }, { action: "content.news_imported", entityType: "NewsArticle", entityId: null, summary: log.join("; ") });
  console.log(log.map((l) => `- ${l}`).join("\n"));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
