-- Run after publishing the updated web and courier/merchant mobile builds.
UPDATE private.ce_checkout_code_rollout SET enabled = true WHERE singleton;
