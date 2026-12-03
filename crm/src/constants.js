'use strict';

const ROLES = ['admin', 'sales', 'recruiter', 'finance'];
const DEAL_STAGES = ['new', 'contacted', 'meeting', 'proposal', 'negotiation', 'won', 'lost'];
const APP_STAGES = ['sourced', 'screened', 'submitted', 'interview', 'selected', 'offered', 'joined', 'rejected', 'dropped'];
const OPEN_APP_STAGES = ['sourced', 'screened', 'submitted', 'interview', 'selected', 'offered'];
const JOB_STATUSES = ['open', 'on_hold', 'filled', 'cancelled'];
const CLIENT_TYPES = ['Multi-specialty Hospital', 'Super-specialty Hospital', 'Nursing Home', 'Dental Clinic / Chain',
  'Diagnostic Centre / Lab', 'Clinic', 'Pharma / Healthcare Company', 'Other'];
const JOB_CATEGORIES = ['dental', 'doctors', 'surgical', 'critical_care', 'nursing', 'technicians', 'admin'];
const LEAD_SOURCES = ['Website', 'Referral', 'Cold Call', 'WhatsApp', 'LinkedIn', 'Event', 'Existing Client', 'Other'];
const CANDIDATE_SOURCES = ['Website', 'Naukri', 'Indeed', 'LinkedIn', 'Referral', 'WhatsApp', 'Walk-in', 'Database', 'Other'];
const ACTIVITY_KINDS = ['note', 'call', 'meeting', 'email', 'whatsapp', 'task'];
const INDIAN_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];

// Public application tracker steps shown on the website (1..5)
const PUBLIC_STEP = { sourced: 1, screened: 2, submitted: 2, interview: 3, selected: 4, offered: 4, joined: 5 };
const PUBLIC_STATUS = {
  sourced: 'Application Registered',
  screened: 'Profile Screened',
  submitted: 'Shortlisted & Shared with Hospital',
  interview: 'Interview Scheduled',
  selected: 'Selected',
  offered: 'Selected & Offer Issued',
  joined: 'Joined',
  rejected: 'Not Shortlisted',
  dropped: 'Application Closed',
};

module.exports = {
  ROLES, DEAL_STAGES, APP_STAGES, OPEN_APP_STAGES, JOB_STATUSES, CLIENT_TYPES, JOB_CATEGORIES,
  LEAD_SOURCES, CANDIDATE_SOURCES, ACTIVITY_KINDS, INDIAN_STATES, PUBLIC_STEP, PUBLIC_STATUS,
};
