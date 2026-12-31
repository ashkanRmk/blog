export type Comment = {
  id: string;
  created_at: string;
  name: string;
  post_slug: string;
  body: string;
  parent: string | null;
};

export type CreateCommentInput = Pick<Comment, "name" | "post_slug" | "body" | "parent"> & {
  email: string;
};
