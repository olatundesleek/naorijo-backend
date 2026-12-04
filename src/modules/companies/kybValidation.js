import Joi from 'joi';

export const kybSubmissionSchema = Joi.object({
  cacNumber: Joi.string().trim().min(2).max(64).required(),
  companySecretaryName: Joi.string().trim().min(2).max(160).required(),
  companySecretaryEmail: Joi.string().trim().email({ tlds: { allow: false } }).max(254).required()
}).required();

export const adminKybListSchema = Joi.object({
  status: Joi.string().valid('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED').default('UNDER_REVIEW'),
  page: Joi.number().integer().min(1).default(1),
  pageSize: Joi.number().integer().min(1).max(100).default(25),
  search: Joi.string().trim().max(100).allow('')
}).required();

export const adminKybStatusSchema = Joi.object({
  status: Joi.string().valid('APPROVED', 'REJECTED', 'UNDER_REVIEW', 'SUSPENDED').required(),
  reason: Joi.string().trim().min(1).max(2000).allow('')
}).required();

export const adminKybParamsSchema = Joi.object({
  companyId: Joi.string().trim().min(1).max(64).required(),
  documentType: Joi.string().valid(
    'cacCertificate', 'memorandumArticles', 'cacStatusReport', 'authorizationLetter', 'boardResolution'
  )
}).required();
