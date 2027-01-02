import {
    ensureCashBinders
} from '../binders/binders.repository.js';

import {pool} from '../../config/database.js';

// Default income categories
const incomeCategories = [
    'Salary',
    'Freelancing',
    'Business Income',
    'Gifts Received',
    'Interest Received',
    'Other Income'
];

// Default expense categories
const expenseCategories = [
    'Food',
    'Commute',
    'Rent',
    'Electricity',
    'Water',
    'Communication',
    'Financial Assistance',
    'Gifts',
    'Healthcare',
    'Emergency',
    'Bank Charges',
    'Interest Paid',
    'Other Expenses'
];

//find user by email
export const  findUserByEmail = async (email)=>{
    const result = await pool.query(
        'SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]
    );

    return result.rows[0] || null;
};


//create user
export const createUser = async(user)=>{
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        //Insert user
        const result = await client.query(
            'INSERT INTO users (first_name, last_name, email, phone_number, password_hash) VALUES ($1, $2,$3, $4, $5) RETURNING id, first_name, last_name, email, phone_number, status, created_at', [user.first_name, user.last_name, user.email, user.phone_number || null, user.password_hash]
        );

        const createdUser = result.rows[0];
        //Create user settings
        await client.query(
            'INSERT INTO user_settings (user_id) VALUES ($1)', [createdUser.id]
        );

        //create default income categories
        for(const category of incomeCategories){
            await client.query(
                'INSERT INTO categories(user_id, name, category_type) VALUES ($1, $2, $3)',[createdUser.id, category, 'INCOME']
            )
        }

        //Create default expense categories
        for(const category of expenseCategories){
            await client.query(
                'INSERT INTO categories (user_id, name, category_type) VALUES ($1, $2, $3)', [createdUser.id, category, 'EXPENSE']
            )
        }



        // Create default Money Binder with zero opening balance.
        await ensureCashBinders(client, createdUser.id);

        await client.query('COMMIT');

        return createdUser;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;

    } finally {
        client.release();
    }
};


//create a user authentication session
export const createSession = async (session) => {

    const result = await pool.query(
        `WITH authenticated_user AS (
            SELECT id
            FROM users
            WHERE id = $1
              AND password_hash = $4
              AND status = 'ACTIVE'
            FOR UPDATE
        )
        INSERT INTO user_sessions (
            user_id, token_id, expires_at
        )
        SELECT id, $2, $3
        FROM authenticated_user
        RETURNING id`,
        [
            session.user_id,
            session.token_id,
            session.expires_at,
            session.password_hash
        ]
    );

    if (!result.rowCount) {
        const error = new Error('Please log in again');
        error.statusCode = 401;
        throw error;
    }

    return result.rows[0];
};

export const findSession = async (tokenId, userId) => {

    const result = await pool.query(
        `SELECT
            s.id,
            s.user_id,
            s.token_id,
            s.expires_at,
            s.revoked_at,
            u.status AS user_status
        FROM user_sessions s
        INNER JOIN users u ON u.id = s.user_id
        WHERE s.token_id = $1
        AND s.user_id = $2`,
        [tokenId, userId]
    );

    return result.rows[0] || null;
};

//Revoke authentication session
export const revokeSession = async(sessionId, userId)=>{
    const result = await pool.query(
        'UPDATE user_sessions SET revoked_at = NOW() WHERE id=$1 AND user_id =$2 AND revoked_at IS NULL RETURNING id', [sessionId, userId]
    );

    return result.rows[0] || null;
}
