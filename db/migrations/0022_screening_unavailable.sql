-- 0022: real sanctions screening (UN Security Council consolidated list). When the list cannot be read at the moment a
-- profile is saved, the customer is not passed silently: a review case "screening_unavailable" opens for staff.
ALTER TABLE aml_cases DROP CONSTRAINT aml_cases_rule_check;
ALTER TABLE aml_cases ADD CONSTRAINT aml_cases_rule_check CHECK (rule IN ('sanctions_hit', 'pep_hit', 'large_deposit', 'structuring', 'rapid_withdrawal', 'high_risk_country', 'document_reuse', 'phone_reuse', 'screening_unavailable'));
