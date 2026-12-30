BEGIN;

INSERT INTO money_types (id,code,name,description) VALUES
    (1,'CASH','Cash','Physical money held by the user'),
    (2,'BANK','Bank','Money held in bank accounts'),
    (3,'MOBILE_MONEY','Mobile Money','Money held in mobile money wallets')
ON CONFLICT (id) DO UPDATE SET
    code=EXCLUDED.code,
    name=EXCLUDED.name,
    description=EXCLUDED.description;

-- Global account purposes (user_id IS NULL); users may add their own purposes.
INSERT INTO account_purposes (user_id,code,name,description,is_savings) VALUES
    (NULL,'EVERYDAY','Everyday spending','Primary account for daily spending',FALSE),
    (NULL,'SAVINGS','Savings','Account intended for savings',TRUE),
    (NULL,'INCOME','Income receiving','Account used to receive income',FALSE),
    (NULL,'BILLS','Bills','Account reserved for recurring bills',FALSE),
    (NULL,'BUSINESS','Business','Account used for business-related money',FALSE)
ON CONFLICT DO NOTHING;

COMMIT;
