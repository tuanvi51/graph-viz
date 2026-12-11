import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email không hợp lệ').max(255),
  password: z
    .string()
    .min(8, 'Mật khẩu tối thiểu 8 ký tự')
    .max(128, 'Mật khẩu tối đa 128 ký tự'),
  name: z.string().trim().min(1, 'Tên hiển thị không được trống').max(100),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email không hợp lệ').max(255),
  password: z.string().min(1, 'Thiếu mật khẩu').max(128),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Thiếu mật khẩu hiện tại').max(128),
    newPassword: z
      .string()
      .min(8, 'Mật khẩu mới tối thiểu 8 ký tự')
      .max(128, 'Mật khẩu mới tối đa 128 ký tự'),
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'Mật khẩu mới phải khác mật khẩu hiện tại',
    path: ['newPassword'],
  });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export interface UserQuotaDto {
  usedStorageBytes: number;
  maxStorageBytes: number;
  activeJobs: number;
  maxConcurrentJobs: number;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  createdAt: string;
  quota?: UserQuotaDto;
}

export interface AuthSessionDto {
  accessToken: string;
  user: UserDto;
}
