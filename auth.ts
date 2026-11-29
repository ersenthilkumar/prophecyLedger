import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { sql } from '@/lib/db';
import authConfig from './auth.config';

export const { handlers, auth, signIn, signOut } = NextAuth(async () => ({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        email:    { label: 'Email',    type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const rows = await sql`
          SELECT id, email, name, password_hash, active
          FROM   users
          WHERE  LOWER(email) = LOWER(${credentials.email as string})
          LIMIT  1
        `;
        const user = rows[0];
        if (!user || !user.active) return null;

        const valid = await bcrypt.compare(
          credentials.password as string,
          user.password_hash as string,
        );
        if (!valid) return null;

        await sql`UPDATE users SET last_login_at = NOW() WHERE id = ${user.id}`;

        return { id: String(user.id), name: user.name as string, email: user.email as string };
      },
    }),
  ],
}));
