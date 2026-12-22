import { apiClient } from './client';

export interface Comment {
  id: string;
  content: string;
  author_id: string;
  author_name?: string;
  parent_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCommentRequest {
  commentText: string;
  remarkId: string;
}

export const CommentsApi = {
  getCommentsByRemark: async (remarkId: string): Promise<Comment[]> => {
    return apiClient.get(`/remarks/${remarkId}/comments`);
  },

  createComment: async (
    remarkId: string,
    data: CreateCommentRequest,
  ): Promise<Comment> => {
    return apiClient.post(`/remarks/${remarkId}/comments`, data);
  },

  deleteComment: async (commentId: string): Promise<void> => {
    return apiClient.delete(`/remarks/comments/${commentId}`);
  },
};
