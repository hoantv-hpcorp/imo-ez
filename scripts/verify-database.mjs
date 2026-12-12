import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

function databaseClient(variable) {
  const connectionString = process.env[variable];
  if (!connectionString) throw new Error(`Set ${variable} in the verification shell.`);
  return new Client({ connectionString, connectionTimeoutMillis: 5_000 });
}

async function verifyRole(client, role, schemaUsage) {
  const { rows } = await client.query(`
    select current_user as role, rolbypassrls, rolsuper, rolcreatedb, rolcreaterole,
           has_schema_privilege('imo_private', 'USAGE') as schema_usage
    from pg_roles where rolname = current_user
  `);
  assert.deepEqual(rows, [{
    role,
    rolbypassrls: false,
    rolsuper: false,
    rolcreatedb: false,
    rolcreaterole: false,
    schema_usage: schemaUsage,
  }]);
}

async function visibleIds(client, table, ids) {
  const { rows } = await client.query(
    `select id from imo_private.${table} where id = any($1::uuid[])`,
    [ids],
  );
  return rows.map(({ id }) => id);
}

async function checkAccount(client, accountId, familyIds, membershipIds, expected) {
  await client.query("begin");
  try {
    await client.query("select set_config('imo.account_id', $1, true)", [accountId]);
    assert.deepEqual(await visibleIds(client, "families", familyIds), expected.families);
    assert.deepEqual(await visibleIds(client, "memberships", membershipIds), expected.memberships);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function verify() {
  const migrator = databaseClient("DIRECT_DATABASE_URL");
  const runtime = databaseClient("DATABASE_URL");
  const importer = databaseClient("IMPORTER_DATABASE_URL");
  const worker = databaseClient("WORKER_DATABASE_URL");
  const clients = [migrator, runtime, importer, worker];
  const accountIds = [randomUUID(), randomUUID()];
  const familyIds = [randomUUID(), randomUUID()];
  const membershipIds = [randomUUID(), randomUUID()];

  try {
    await Promise.all(clients.map((client) => client.connect()));
    await verifyRole(migrator, "imo_migrator", true);
    await verifyRole(runtime, "imo_app", true);
    const { rows: [{ catalog_installed: catalogInstalled, timing_installed: timingInstalled, retry_installed: retryInstalled }] } = await migrator.query(
      `select to_regclass('imo_private.paper_versions') is not null as catalog_installed,
              to_regclass('imo_private.question_activities') is not null as timing_installed,
              to_regclass('imo_private.retry_items') is not null as retry_installed`,
    );
    await verifyRole(importer, "imo_importer", catalogInstalled);
    await verifyRole(worker, "imo_worker", timingInstalled);
    if (timingInstalled) {
      const { rows: [workerPerms] } = await worker.query(`
        select has_table_privilege('imo_private.attempts', 'SELECT') as can_read_attempts,
               has_column_privilege('imo_private.attempts', 'status', 'UPDATE') as can_finalize_attempts,
               has_column_privilege('imo_private.attempts', 'revision', 'UPDATE') as can_edit_revision,
               has_table_privilege('imo_private.attempt_answers', 'INSERT, UPDATE, DELETE') as can_mutate_answers,
               has_table_privilege('imo_private.system_grades', 'INSERT') as can_insert_grades,
               has_table_privilege('imo_private.system_grades', 'UPDATE, DELETE') as can_mutate_grades,
               has_table_privilege('imo_private.families', 'SELECT, INSERT, UPDATE, DELETE') as family_access,
               has_column_privilege('imo_private.question_versions', 'solution', 'SELECT') as can_read_solution
      `);
      assert.deepEqual(workerPerms, {
        can_read_attempts: true,
        can_finalize_attempts: true,
        can_edit_revision: false,
        can_mutate_answers: false,
        can_insert_grades: true,
        can_mutate_grades: false,
        family_access: false,
        can_read_solution: false,
      });
    }
    if (retryInstalled) {
      const { rows: [workerFollowUp] } = await worker.query(`
        select has_column_privilege('imo_private.paper_assignments', 'fulfilled_at', 'UPDATE') as can_fulfill_assignment,
               has_table_privilege('imo_private.paper_assignments', 'INSERT, DELETE') as can_write_assignments,
               has_table_privilege('imo_private.retry_items', 'SELECT, INSERT') as can_queue_retry,
               has_column_privilege('imo_private.retry_items', 'butterfly_earned_at', 'UPDATE') as can_award_butterfly,
               has_table_privilege('imo_private.retry_sources', 'DELETE') as can_remove_sources,
               has_table_privilege('imo_private.parent_notes', 'SELECT') as can_read_notes
      `);
      assert.deepEqual(workerFollowUp, {
        can_fulfill_assignment: true,
        can_write_assignments: false,
        can_queue_retry: true,
        can_award_butterfly: false,
        can_remove_sources: false,
        can_read_notes: false,
      });
      const { rows: [retryAccess] } = await runtime.query(`
        select row_security_active('imo_private.paper_assignments'::regclass)
                 and row_security_active('imo_private.parent_notes'::regclass)
                 and row_security_active('imo_private.retry_items'::regclass)
                 and row_security_active('imo_private.retry_sources'::regclass)
                 and row_security_active('imo_private.retry_sessions'::regclass)
                 and row_security_active('imo_private.retry_session_items'::regclass)
                 and row_security_active('imo_private.retry_responses'::regclass) as retry_rls,
               has_table_privilege('imo_private.parent_notes', 'UPDATE, DELETE') as can_edit_notes,
               has_column_privilege('imo_private.parent_notes', 'text', 'UPDATE') as can_rewrite_notes,
               has_table_privilege('imo_private.retry_responses', 'UPDATE, DELETE') as can_edit_responses,
               has_table_privilege('imo_private.retry_items', 'DELETE') as can_delete_items,
               has_column_privilege('imo_private.retry_items', 'learner_id', 'UPDATE') as can_move_items,
               has_function_privilege('imo_private.retry_session_solution(uuid, uuid)', 'EXECUTE') as can_read_retry_solution
      `);
      assert.deepEqual(retryAccess, {
        retry_rls: true,
        can_edit_notes: false,
        can_rewrite_notes: false,
        can_edit_responses: false,
        can_delete_items: false,
        can_move_items: false,
        can_read_retry_solution: true,
      });
    }
    if (catalogInstalled) {
      const { rows: [permissions] } = await importer.query(`
        select has_table_privilege('imo_private.paper_versions', 'INSERT') as can_import,
               has_table_privilege('imo_private.families', 'SELECT, INSERT, UPDATE, DELETE') as family_access,
               has_column_privilege('imo_private.papers', 'locked', 'UPDATE') as can_lock,
               has_table_privilege('imo_private.content_import_events', 'SELECT') as can_read_audit
      `);
      assert.deepEqual(permissions, { can_import: true, family_access: false, can_lock: false, can_read_audit: false });
    }

    const { rows: [access] } = await runtime.query(`
      select row_security_active('imo_private.families'::regclass) as rls_active,
             has_table_privilege('imo_private.families', 'INSERT, UPDATE, DELETE') as can_write,
             has_schema_privilege('imo_private', 'CREATE') as can_create
    `);
    assert.deepEqual(access, { rls_active: true, can_write: false, can_create: false });

    const { rows: [{ attempts_installed: attemptsInstalled, grades_installed: gradesInstalled, reviews_installed: reviewsInstalled }] } = await migrator.query(
      `select to_regclass('imo_private.attempts') is not null as attempts_installed,
              to_regclass('imo_private.system_grades') is not null as grades_installed,
              to_regclass('imo_private.review_revisions') is not null as reviews_installed`,
    );
    if (attemptsInstalled) {
      const { rows: [attemptAccess] } = await runtime.query(`
        select row_security_active('imo_private.learner_settings'::regclass) as settings_rls,
               row_security_active('imo_private.attempts'::regclass) as attempts_rls,
               row_security_active('imo_private.attempt_answers'::regclass) as answers_rls,
               has_column_privilege('imo_private.question_versions', 'content', 'SELECT') as can_read_prompt,
               has_column_privilege('imo_private.question_versions', 'answer', 'SELECT') as can_read_answer,
               has_column_privilege('imo_private.question_versions', 'solution', 'SELECT') as can_read_solution,
               has_column_privilege('imo_private.papers', 'locked', 'UPDATE') as can_lock_paper
      `);
      assert.deepEqual(attemptAccess, {
        settings_rls: true,
        attempts_rls: true,
        answers_rls: true,
        can_read_prompt: true,
        can_read_answer: gradesInstalled,
        can_read_solution: false,
        can_lock_paper: false,
      });
    }
    if (gradesInstalled) {
      const { rows: [gradeAccess] } = await runtime.query(`
        select row_security_active('imo_private.system_grades'::regclass) as grades_rls,
               has_table_privilege('imo_private.system_grades', 'SELECT') as can_read_grades,
               has_table_privilege('imo_private.system_grades', 'INSERT') as can_insert_grades,
               has_table_privilege('imo_private.system_grades', 'UPDATE, DELETE') as can_mutate_grades
      `);
      assert.deepEqual(gradeAccess, {
        grades_rls: true,
        can_read_grades: true,
        can_insert_grades: true,
        can_mutate_grades: false,
      });
    }
    if (reviewsInstalled) {
      const { rows: [reviewAccess] } = await runtime.query(`
        select row_security_active('imo_private.review_revisions'::regclass) as revisions_rls,
               row_security_active('imo_private.grade_overrides'::regclass) as overrides_rls,
               row_security_active('imo_private.accepted_answers'::regclass) as accepted_rls,
               has_table_privilege('imo_private.review_revisions', 'SELECT') as can_read_revisions,
               has_table_privilege('imo_private.review_revisions', 'INSERT') as can_insert_revisions,
               has_table_privilege('imo_private.review_revisions', 'UPDATE, DELETE') as can_mutate_revisions,
               has_table_privilege('imo_private.grade_overrides', 'SELECT, INSERT, UPDATE, DELETE') as can_manage_overrides,
               has_table_privilege('imo_private.accepted_answers', 'SELECT, INSERT') as can_use_accepted,
               has_column_privilege('imo_private.accepted_answers', 'removed_at', 'UPDATE') as can_remove_accepted,
               has_column_privilege('imo_private.accepted_answers', 'raw_text', 'UPDATE') as can_edit_accepted_text,
               has_table_privilege('imo_private.accepted_answers', 'DELETE') as can_delete_accepted
      `);
      assert.deepEqual(reviewAccess, {
        revisions_rls: true,
        overrides_rls: true,
        accepted_rls: true,
        can_read_revisions: true,
        can_insert_revisions: true,
        can_mutate_revisions: false,
        can_manage_overrides: true,
        can_use_accepted: true,
        can_remove_accepted: true,
        can_edit_accepted_text: false,
        can_delete_accepted: false,
      });
    }
    if (timingInstalled) {
      const { rows: [timingAccess] } = await runtime.query(`
        select row_security_active('imo_private.question_activities'::regclass) as activities_rls,
               row_security_active('imo_private.attempt_activity_sessions'::regclass) as sessions_rls,
               has_table_privilege('imo_private.question_activities', 'SELECT, INSERT, UPDATE') as can_use_activities,
               has_table_privilege('imo_private.question_activities', 'DELETE') as can_delete_activities,
               has_table_privilege('imo_private.attempt_activity_sessions', 'SELECT, INSERT, UPDATE') as can_use_sessions,
               has_table_privilege('imo_private.attempt_activity_sessions', 'DELETE') as can_delete_sessions
      `);
      assert.deepEqual(timingAccess, {
        activities_rls: true,
        sessions_rls: true,
        can_use_activities: true,
        can_delete_activities: false,
        can_use_sessions: true,
        can_delete_sessions: false,
      });
    }
    const { rows: [{ insights_installed: insightsInstalled }] } = await migrator.query(
      "select to_regclass('imo_private.attempt_activity_days') is not null as insights_installed",
    );
    if (insightsInstalled) {
      const { rows: [insightAccess] } = await runtime.query(`
        select row_security_active('imo_private.attempt_activity_days'::regclass) as days_rls,
               has_table_privilege('imo_private.attempt_activity_days', 'SELECT, INSERT, UPDATE') as can_use_days,
               has_table_privilege('imo_private.attempt_activity_days', 'DELETE') as can_delete_days,
               has_column_privilege('imo_private.attempt_answers', 'first_answered_at', 'UPDATE') as can_mark_first_answer
      `);
      assert.deepEqual(insightAccess, {
        days_rls: true,
        can_use_days: true,
        can_delete_days: false,
        can_mark_first_answer: true,
      });
    }

    const { rows: [{ email_installed: emailInstalled }] } = await migrator.query(
      "select to_regclass('imo_private.email_deliveries') is not null as email_installed",
    );
    if (emailInstalled) {
      const { rows: [emailAccess] } = await runtime.query(`
        select row_security_active('imo_private.notification_preferences'::regclass)
                 and row_security_active('imo_private.email_deliveries'::regclass) as email_rls,
               has_table_privilege('imo_private.email_deliveries', 'INSERT, UPDATE, DELETE') as can_write_deliveries,
               has_function_privilege('imo_private.email_delivery_input(uuid)', 'EXECUTE') as can_read_mail_inputs,
               has_function_privilege('imo_private.claim_email_delivery(uuid)', 'EXECUTE') as can_send
      `);
      assert.deepEqual(emailAccess, {
        email_rls: true,
        can_write_deliveries: false,
        can_read_mail_inputs: false,
        can_send: false,
      });
      const { rows: [mailWorker] } = await worker.query(`
        select has_table_privilege('imo_private.email_deliveries', 'SELECT, INSERT, UPDATE, DELETE') as queue_access,
               has_table_privilege('imo_private.invitations', 'SELECT') as can_read_invitations,
               has_function_privilege('imo_private.claim_email_delivery(uuid)', 'EXECUTE') as can_send
      `);
      assert.deepEqual(mailWorker, { queue_access: false, can_read_invitations: false, can_send: true });
    }

    await migrator.query("begin");
    try {
      await migrator.query(
        "insert into imo_private.accounts (id) select unnest($1::uuid[])",
        [accountIds],
      );
      await migrator.query(
        "insert into imo_private.families (id) select unnest($1::uuid[])",
        [familyIds],
      );
      await migrator.query(
        `insert into imo_private.memberships (id, account_id, family_id, role)
         select *, 'ADMIN'::imo_private.family_role
         from unnest($1::uuid[], $2::uuid[], $3::uuid[])`,
        [membershipIds, accountIds, familyIds],
      );
      await migrator.query("commit");
    } catch (error) {
      await migrator.query("rollback");
      throw error;
    }

    try {
      assert.deepEqual(await visibleIds(runtime, "families", familyIds), []);
      for (const index of [0, 1]) {
        await checkAccount(runtime, accountIds[index], familyIds, membershipIds, {
          families: [familyIds[index]], memberships: [membershipIds[index]],
        });
      }
      assert.deepEqual(await visibleIds(runtime, "families", familyIds), []);

      await migrator.query(
        "update imo_private.memberships set ended_at = now() where id = $1",
        [membershipIds[0]],
      );
      await checkAccount(runtime, accountIds[0], familyIds, membershipIds, {
        families: [], memberships: [],
      });
    } finally {
      await migrator.query("begin");
      try {
        await migrator.query("delete from imo_private.memberships where id = any($1::uuid[])", [membershipIds]);
        await migrator.query("delete from imo_private.families where id = any($1::uuid[])", [familyIds]);
        await migrator.query("delete from imo_private.accounts where id = any($1::uuid[])", [accountIds]);
        await migrator.query("commit");
      } catch (error) {
        await migrator.query("rollback");
        throw error;
      }
    }
  } finally {
    await Promise.all(clients.map((client) => client.end()));
  }
}

try {
  await verify();
  console.log("Passed role separation, family RLS, transaction context reset, and membership revocation.");
} catch (error) {
  console.error(`Database verification failed. ${error.code ?? error.message}`);
  process.exitCode = 1;
}
