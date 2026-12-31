import {
    getMoneyTypes,
    getAccountPurposes,
    createUserAccount,
    getUserAccounts,
    getUserAccountById,
    updateUserAccount,
    archiveUserAccount,
    restoreUserAccount,
    getAccountHistory
} from './accounts.service.js';

import {successResponse, errorResponse} from '../../utils/response.js';

//Retrieve available money types
export const listMoneyTypes = async (req, res)=>{
    try {
        const moneyTypes = await getMoneyTypes();

        return successResponse(
            res, 'Money types retrieved successfully', moneyTypes
        )
    } catch (error) {
        console.error('Retrieve money types error:', error.message);

        return errorResponse(
            res,
            'Failed to retrieve money types',
            500
        )

    }
}


    //Retrieve available account purposes
    export const listAccountPurposes = async (req, res)=>{
        try {
            //extract authenticated user id
            const userId = req.user.id;

            //retrieve default and personal account purposes
            const purposes = await getAccountPurposes(userId);

            return successResponse(
                res,
                'Account purposes retrieved successfully',
                purposes
            )

        } catch (error) {
            console.error('Retrieve account purposes error', error.message);

            return errorResponse(
                res,
                'Failed to retrieve account purposes',
                500
            )

        }
    }

    // Create a financial account
export const createFinancialAccount = async (req, res) => {

    try {
        // Extract authenticated user ID
        const userId = req.user.id;

        // Retrieve submitted account details
        const accountData = req.body;

        // Validate and create financial account
        const account = await createUserAccount(
            userId,
            accountData
        );

        // Return newly created account
        return successResponse(
            res,
            'Financial account created successfully',
            account,
            201
        );

    } catch (error) {

        // Handle expected validation and conflict errors
        if ([400, 409].includes(error.statusCode)) {
            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        // Log unexpected errors on the backend
        console.error('Create financial account error:', error.message);

        // Return generic error to the client
        return errorResponse(
            res,
            'Failed to create financial account',
            500
        );
    }
};


// Retrieve financial accounts and balance summaries
export const listUserAccounts = async (req, res) => {

    try {
        // Extract authenticated user ID
        const userId = req.user.id;

        // Retrieve user accounts
        const accounts = await getUserAccounts(userId, req.query.status ?? 'ACTIVE');

        return successResponse(
            res,
            'Financial accounts retrieved successfully',
            accounts
        );

    } catch (error) {

        if (error.statusCode === 400) {
            return errorResponse(res, error.message, 400);
        }

        console.error('Retrieve accounts error:', error.message);

        return errorResponse(
            res,
            'Failed to retrieve financial accounts',
            500
        );
    }
};

// Retrieve individual financial account details
export const getAccountDetails = async (req, res) => {

    try {
        // Extract authenticated user ID
        const userId = req.user.id;

        // Extract account ID from URL
        const accountId = req.params.id;

        // Retrieve account details
        const account = await getUserAccountById(
            userId,
            accountId
        );

        return successResponse(
            res,
            'Account details retrieved successfully',
            account
        );

    } catch (error) {

        // Handle expected errors
        if ([400, 404].includes(error.statusCode)) {
            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        // Log unexpected errors
        console.error('Retrieve account details error:', error.message);

        return errorResponse(
            res,
            'Failed to retrieve account details',
            500
        );
    }
};

// Update an existing financial account
export const updateFinancialAccount = async (req, res) => {

    try {

        // Extract authenticated user ID
        const userId = req.user.id;

        // Extract account ID from URL
        const accountId = req.params.id;

        // Retrieve submitted account changes
        const accountData = req.body;

        // Validate and update financial account
        const updatedAccount = await updateUserAccount(
            userId,
            accountId,
            accountData
        );

        // Return updated financial account
        return successResponse(
            res,
            'Financial account updated successfully',
            updatedAccount
        );

    } catch (error) {

        // Handle expected business and validation errors
        if ([400, 404, 409].includes(error.statusCode)) {

            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        // Log unexpected backend errors
        console.error(
            'Update financial account error:',
            error.message
        );

        // Return generic server error
        return errorResponse(
            res,
            'Failed to update financial account',
            500
        );
    }
};


// Archive a financial account
export const archiveFinancialAccount = async (req, res) => {

    try {

        // Extract authenticated user and account ID
        const userId = req.user.id;
        const accountId = req.params.id;

        // Archive the financial account
        const account = await archiveUserAccount(
            userId,
            accountId
        );

        return successResponse(
            res,
            'Financial account archived successfully',
            account
        );

    } catch (error) {

        // Return specific financial dependencies
        if (
            error.statusCode === 409 &&
            Array.isArray(error.dependencies)
        ) {
            return res.status(409).json({
                status: 'error',
                message: error.message,
                dependencies: error.dependencies
            });
        }

        // Handle expected business errors
        if ([400, 404, 409].includes(error.statusCode)) {

            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        // Log unexpected errors
        console.error(
            'Archive financial account error:',
            error.message
        );

        return errorResponse(
            res,
            'Failed to archive financial account',
            500
        );
    }
};


// Restore an archived financial account
export const restoreFinancialAccount = async (req, res) => {

    try {

        // Extract authenticated user and account ID
        const userId = req.user.id;
        const accountId = req.params.id;

        // Restore financial account
        const account = await restoreUserAccount(
            userId,
            accountId
        );

        return successResponse(
            res,
            'Financial account restored successfully',
            account
        );

    } catch (error) {

        // Handle expected business errors
        if ([400, 404, 409].includes(error.statusCode)) {

            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        // Log unexpected errors
        console.error(
            'Restore financial account error:',
            error.message
        );

        return errorResponse(
            res,
            'Failed to restore financial account',
            500
        );
    }
};


// Retrieve financial account transaction history
export const listAccountHistory = async (req, res) => {

    try {

        const history = await getAccountHistory(
            req.user.id,
            req.params.id,
            req.query
        );

        return successResponse(
            res,
            'Account transaction history retrieved successfully',
            history
        );

    } catch (error) {

        if ([400, 404].includes(error.statusCode)) {
            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        console.error(
            'Account history retrieval error:',
            error.message
        );

        return errorResponse(
            res,
            'Failed to retrieve account transaction history',
            500
        );
    }
};
