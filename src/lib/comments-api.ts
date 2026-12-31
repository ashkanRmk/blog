import type { Comment, CreateCommentInput } from "../types/comments";

export async function getComments(postSlug: string): Promise<Comment[]> {
  const query = new URLSearchParams({ post_slug: postSlug });
  const response = await fetch(`/api/comments?${query}`);
  if (!response.ok) throw new Error("Failed to load comments");
  return response.json();
}

export async function createComment(input: CreateCommentInput): Promise<void> {
  const response = await fetch("/api/comments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Failed to submit comment");
}
