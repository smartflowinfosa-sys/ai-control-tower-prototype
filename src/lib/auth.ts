import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { normalizePermissions } from "@/lib/permissions";
import { logSystemAction } from "@/lib/auditLog";

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        username: { label: "اسم المستخدم", type: "text" },
        password: { label: "كلمة المرور", type: "password" }
      },
      async authorize(credentials) {
        const rawUsername = String(credentials?.username || "").trim();
        const rawPassword = String(credentials?.password || "");
        if (!rawUsername || !rawPassword) return null;

        const supabaseAdmin = getSupabaseAdmin();
        const escapedPattern = rawUsername.replace(/[%_\\]/g, "\\$&");

        let { data: users, error } = await supabaseAdmin
          .from('app_users')
          .select('id, username, role, password, name_ar, name_en, email, job_title, preferred_language, permissions, allowed_sections')
          .ilike('username', escapedPattern);

        if (error && (/permissions|allowed_sections/i.test(error.message || '') || error.code === '42703' || error.code === 'PGRST204')) {
          const fallbackWithSections = await supabaseAdmin
            .from('app_users')
            .select('id, username, role, password, name_ar, name_en, email, job_title, preferred_language, allowed_sections')
            .ilike('username', escapedPattern);

          if (!fallbackWithSections.error) {
            users = (fallbackWithSections.data || []).map((u) => ({ ...u, permissions: null }));
            error = null;
          } else {
            const minimalFallback = await supabaseAdmin
              .from('app_users')
              .select('id, username, role, password, name_ar, name_en, email, job_title, preferred_language')
              .ilike('username', escapedPattern);
            users = (minimalFallback.data || []).map((u) => ({
              ...u,
              permissions: null,
              allowed_sections: null,
            }));
            error = minimalFallback.error;
          }
        }

        console.log(`[NextAuth Authorize] Query username: "${rawUsername}", rows returned: ${users?.length ?? 0}, error:`, error);

        if (error) {
          console.error("[NextAuth Authorize] Supabase query error:", error.message);
          throw new Error("اسم المستخدم غير صحيح");
        }

        const matchedRows = (users || []).filter(
          (u) => String(u.username || "").trim().toLowerCase() === rawUsername.toLowerCase()
        );
        const user = matchedRows[0] || (users && users.length > 0 ? users[0] : null);

        if (!user) {
          throw new Error("اسم المستخدم غير صحيح");
        }

        const passwordsMatch = await bcrypt.compare(rawPassword, user.password);
        if (!passwordsMatch) {
          console.warn(`[NextAuth Authorize] Password mismatch for username: "${rawUsername}"`);
          throw new Error("كلمة المرور غير صحيحة");
        }

        const effectivePermissions = normalizePermissions(user.permissions, user.allowed_sections);

        // Update live presence & last login timestamp + log authentication event
        try {
          const nowIso = new Date().toISOString();
          await supabaseAdmin
            .from('app_users')
            .update({ last_login_at: nowIso, last_seen_at: nowIso })
            .eq('id', user.id);

          await logSystemAction({
            user_id: user.id,
            username: user.username,
            employee_name: user.name_ar || user.name_en || user.username,
            module: 'auth',
            action_type: 'login',
            entity_ref: user.username,
            summary_ar: 'تسجيل دخول إلى النظام',
            source: 'web',
          });
        } catch (presenceErr) {
          console.warn('[NextAuth Authorize] Presence/audit update skipped:', presenceErr);
        }

        console.log(`[NextAuth Authorize] Successful login for username: "${user.username}" (role: ${user.role})`);
        return {
          id: user.id,
          name: user.username,
          role: user.role,
          username: user.username,
          name_ar: user.name_ar,
          name_en: user.name_en,
          email: user.email,
          job_title: user.job_title,
          preferred_language: user.preferred_language,
          permissions: Array.isArray(effectivePermissions) ? effectivePermissions : [],
          allowed_sections: Array.isArray(user.allowed_sections) ? user.allowed_sections : null,
        };
      }
    })
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.username = user.username;
        token.name_ar = user.name_ar;
        token.name_en = user.name_en;
        token.email = user.email;
        token.job_title = user.job_title;
        token.preferred_language = user.preferred_language;
        token.permissions = Array.isArray(user.permissions) ? user.permissions : [];
        token.allowed_sections = user.allowed_sections ?? null;
      } else if (!Array.isArray(token.permissions) && (token.id || token.username)) {
        try {
          const supabaseAdmin = getSupabaseAdmin();
          const usernameStr = String(token.username || "").trim();
          const query = usernameStr
            ? supabaseAdmin
                .from('app_users')
                .select('role, name_ar, name_en, email, job_title, preferred_language, permissions, allowed_sections')
                .ilike('username', usernameStr.replace(/[%_\\]/g, "\\$&"))
                .limit(1)
            : supabaseAdmin
                .from('app_users')
                .select('role, name_ar, name_en, email, job_title, preferred_language, permissions, allowed_sections')
                .eq('id', String(token.id))
                .limit(1);

          const { data: rows, error } = await query;
          if (!error && rows && rows.length > 0) {
            const dbUser = rows[0];
            token.role = dbUser.role ?? token.role;
            token.name_ar = dbUser.name_ar ?? token.name_ar;
            token.name_en = dbUser.name_en ?? token.name_en;
            token.email = dbUser.email ?? token.email;
            token.job_title = dbUser.job_title ?? token.job_title;
            token.preferred_language = dbUser.preferred_language ?? token.preferred_language;
            token.permissions = normalizePermissions(dbUser.permissions, dbUser.allowed_sections);
            token.allowed_sections = Array.isArray(dbUser.allowed_sections)
              ? dbUser.allowed_sections
              : token.allowed_sections ?? null;
          }
        } catch {
          // Non-fatal fallback; SectionPermissionsProvider also fetches live permissions
        }
      }

      // Handle client-side session update
      if (trigger === "update" && session) {
        if (session.name_ar !== undefined) token.name_ar = session.name_ar;
        if (session.name_en !== undefined) token.name_en = session.name_en;
        if (session.email !== undefined) token.email = session.email;
        if (session.preferred_language !== undefined) token.preferred_language = session.preferred_language;
        if (session.permissions !== undefined) token.permissions = session.permissions;
        if (session.allowed_sections !== undefined) token.allowed_sections = session.allowed_sections;
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        session.user.username = token.username as string;
        session.user.name_ar = token.name_ar as string;
        session.user.name_en = token.name_en as string;
        session.user.email = token.email as string;
        session.user.job_title = token.job_title as string;
        session.user.preferred_language = token.preferred_language as string;
        session.user.permissions = Array.isArray(token.permissions) ? token.permissions : [];
        session.user.allowed_sections = (token.allowed_sections as string[] | null | undefined) ?? null;
      }
      return session;
    },
    async redirect({ url, baseUrl }) {
      if (url.startsWith("/")) {
        return url === "/login" ? `${baseUrl}/` : `${baseUrl}${url}`;
      }
      if (new URL(url).origin === baseUrl) {
        return new URL(url).pathname === "/login" ? `${baseUrl}/` : url;
      }
      return `${baseUrl}/`;
    }
  },
  pages: {
    signIn: '/login',
    error: '/login',
  },
  session: { strategy: "jwt" },
  secret: process.env.NEXTAUTH_SECRET,
};
