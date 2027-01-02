import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function findAuthUserByEmail(
  adminClient: ReturnType<typeof createClient>,
  email: string,
) {
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) throw error;
    const match = data.users.find(
      (user) => (user.email ?? "").toLowerCase() === email,
    );
    if (match) return match;
    if (data.users.length < 1000) return null;
  }
  throw new Error("Could not safely complete the owner account lookup.");
}

function generateTemporaryPassword() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return "Sv!" + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(500, { error: "Server configuration is incomplete." });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return json(401, { error: "Authentication required." });
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) {
    return json(401, { error: "Your session is invalid. Please sign in again." });
  }

  const { data: isAdmin, error: adminError } = await userClient.rpc("sv_is_platform_admin");
  if (adminError || isAdmin !== true) {
    return json(403, { error: "Only a Super Admin can onboard a business." });
  }

  let input: {
    business_name?: string;
    business_slug?: string;
    owner_name?: string;
    owner_email?: string;
  };
  try {
    input = await req.json();
  } catch {
    return json(400, { error: "Invalid request body." });
  }

  const businessName = (input.business_name ?? "").trim();
  const slug = (input.business_slug ?? "").trim().toLowerCase();
  const ownerName = (input.owner_name ?? "").trim();
  const ownerEmail = (input.owner_email ?? "").trim().toLowerCase();

  if (!businessName || businessName.length > 120) {
    return json(400, { error: "Business name is required (maximum 120 characters)." });
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 50) {
    return json(400, { error: "Use a URL slug with lowercase letters, numbers and internal hyphens." });
  }
  if (!ownerName || ownerName.length > 120) {
    return json(400, { error: "Owner name is required (maximum 120 characters)." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail) || ownerEmail.length > 254) {
    return json(400, { error: "Enter a valid owner email address." });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: existingBusiness, error: lookupError } = await adminClient
    .from("sv_businesses")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (lookupError) {
    console.error("Business slug lookup failed:", {
      code: lookupError.code,
      message: lookupError.message,
      details: lookupError.details,
      hint: lookupError.hint,
    });
    return json(500, { error: "Could not validate the business URL.", database_error: lookupError.message, database_code: lookupError.code });
  }
  if (existingBusiness) return json(409, { error: "That business URL is already in use." });

  let ownerId: string;
  let createdAuthUser = false;
  let temporaryPassword: string | null = null;
  try {
    const existingUser = await findAuthUserByEmail(adminClient, ownerEmail);
    if (existingUser) {
      ownerId = existingUser.id;
    } else {
      temporaryPassword = generateTemporaryPassword();
      const { data: createdData, error: createError } =
        await adminClient.auth.admin.createUser({
          email: ownerEmail,
          password: temporaryPassword,
          email_confirm: true,
          user_metadata: {
            full_name: ownerName,
            second_visit_account: true,
            second_visit_role: "business_owner",
            must_change_password: true,
          },
        });

      if (createError || !createdData.user) {
        return json(400, {
          error: createError?.message || "Could not create the owner account.",
        });
      }
      ownerId = createdData.user.id;
      createdAuthUser = true;
    }
  } catch (error) {
    return json(500, {
      error: error instanceof Error
        ? error.message
        : "Could not verify the owner account.",
    });
  }

  const { data: business, error: businessError } = await adminClient
    .from("sv_businesses")
    .insert({
      name: businessName,
      slug,
      status: "pending",
      created_by: authData.user.id,
    })
    .select("id,name,slug,status")
    .single();

  if (businessError || !business) {
    if (createdAuthUser) await adminClient.auth.admin.deleteUser(ownerId);
    return json(500, {
      error: businessError?.code === "23505"
        ? "That business URL is already in use."
        : "Business creation failed. No business workspace was retained.",
    });
  }

  const { error: membershipError } = await adminClient
    .from("sv_business_memberships")
    .insert({
      business_id: business.id,
      user_id: ownerId,
      role: "owner",
      is_active: true,
    });

  if (membershipError) {
    await adminClient.from("sv_businesses").delete().eq("id", business.id);
    if (createdAuthUser) await adminClient.auth.admin.deleteUser(ownerId);
    return json(500, {
      error: "Could not assign the business owner. The business workspace was rolled back.",
    });
  }

  return json(200, {
    success: true,
    business,
    invitation_sent: false,
    owner_email: ownerEmail,
    owner_account_status: createdAuthUser ? "created_with_temporary_password" : "existing_account_assigned",
    ...(createdAuthUser && temporaryPassword ? { temporary_password: temporaryPassword } : {}),
    message: createdAuthUser
      ? "Business created. Share the temporary password with the owner privately; they should change it immediately after signing in."
      : "Business created and existing user assigned as owner. The owner should sign in with their existing password.",
  });
});
