import axios from 'axios';
import type { PluginContext, TokenResponse } from './types';

/**
 * Brightspace API Client for MAJK Plugin
 * Handles OAuth authentication and API calls to Brightspace LMS
 */
export class BrightspaceClient {
  private clientId: string;
  private clientSecret: string;
  private authUrl: string;
  private tokenUrl: string;
  private redirectUri: string;
  private apiBaseUrl: string;
  private testApiBaseUrl: string;

  private ctx: PluginContext;

  constructor(ctx: PluginContext) {
    this.ctx = ctx;

    // These will be configurable via plugin settings
    this.clientId = '91b51d49-a0f2-4af8-b3c9-b5fcf5489166';
    this.clientSecret = 'yCCvrPER3LT62JGyQyyq7swSHIsa3KlYFsDNb98AmiI';
    this.authUrl = 'https://auth.brightspace.com/oauth2/auth';
    this.tokenUrl = 'https://auth.brightspace.com/core/connect/token';  // CORRECT endpoint per D2L docs
    this.redirectUri = 'https://localhost:3000/auth/brightspace/callback'; // TODO: Update for MAJK

    // Production and test API endpoints
    this.apiBaseUrl = 'https://vanderbilt.brightspace.com/d2l/api';
    this.testApiBaseUrl = 'https://vanderbilttest.brightspace.com/d2l/api';
  }

  /**
   * Get OAuth scopes for Brightspace
   * All scopes have been tested and confirmed working with this OAuth app.
   *
   * Working scopes (Read):
   * - orgunits:course:read: Read course org units and course details
   * - users:own_profile:read: Read own user profile (for whoami)
   * - enrollment:own_enrollment:read: Read own enrollments (for myenrollments)
   * - enrollment:orgunit:read: Read org unit enrollments
   * - content:toc:read: Read course table of contents
   * - content:file:read: Read course files
   * - content:access:read: Read content access information
   * - content:completions:read: Read content completion status
   * - discussions:forums:read: Read discussion forums
   *
   * Working scopes (Write/Manage):
   * - content:file:write: Upload/modify course files
   * - content:completions:write: Update content completion status
   * - content:topics:manage: Create/modify content topics (readings, videos, links)
   * - content:modules:manage: Create/modify content modules (organizational containers)
   * - news:newsitems:manage: Create/manage announcements
   * - surveys:surveys:read: Read surveys
   * - surveys:surveys:create: Create and manage surveys
   *
   * Not authorized:
   * - content:modules:readonly, content:topics:readonly
   * - content:exemptions:write, content:exemptions:delete
   * - enrollment:orgunit:create, enrollment:orgunit:delete
   * - orgunits:course:create
   * - grades:*, discussions:forums:write, discussions:topics:*
   */
  private getScopes(): string {
    return [
      // Core scope - required for basic API access
      'core:*:*',
      // Read scopes
      'orgunits:course:read',
      'users:own_profile:read',
      'enrollment:own_enrollment:read',
      'enrollment:orgunit:read',
      'content:toc:read',
      'content:file:read',
      'content:access:read',
      'content:completions:read',
      'discussions:forums:read',
      // Write/Manage scopes
      'content:file:write',
      'content:completions:write',
      'content:topics:manage',
      'content:modules:manage',
      'news:newsitems:manage',
      // Survey scopes
      'surveys:surveys:read',
      'surveys:surveys:create'
    ].join(' ');
  }

  /**
   * Generate OAuth authorization URL
   */
  getAuthorizationUrl(state?: string): string {
    const stateParam = state || `majk-${Date.now()}`;
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: this.getScopes(),
      state: stateParam
    });
    return `${this.authUrl}?${params.toString()}`;
  }

  /**
   * Exchange authorization code for access token
   */
  async exchangeCodeForToken(authorizationCode: string): Promise<TokenResponse> {
    try {
      this.ctx.logger.info('Token exchange request', {
        tokenUrl: this.tokenUrl,
        clientId: this.clientId,
        redirectUri: this.redirectUri,
        codeLength: authorizationCode.length
      });

      const response = await axios.post(
        this.tokenUrl,
        new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: this.clientId,
          client_secret: this.clientSecret,
          redirect_uri: this.redirectUri,
          code: authorizationCode
        }),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        }
      );

      const tokenData = response.data as TokenResponse;
      const { access_token, refresh_token, expires_in } = tokenData;

      // Store tokens securely in plugin storage
      await this.ctx.storage.set('brightspace_access_token', access_token);
      await this.ctx.storage.set('brightspace_refresh_token', refresh_token);
      await this.ctx.storage.set('brightspace_token_expiry', Date.now() + (expires_in * 1000));

      return tokenData;
    } catch (error: any) {
      this.ctx.logger.error('Token exchange failed', {
        error: error.message,
        responseData: error.response?.data,
        status: error.response?.status,
        statusText: error.response?.statusText,
        headers: error.response?.headers,
        requestUrl: error.config?.url,
        requestMethod: error.config?.method,
        requestHeaders: error.config?.headers,
        requestData: error.config?.data
      });
      throw new Error(`OAuth token exchange failed: ${error.message}`);
    }
  }

  /**
   * Get current access token from storage
   */
  private async getAccessToken(): Promise<string | null> {
    const token = await this.ctx.storage.get('brightspace_access_token');
    const expiry = await this.ctx.storage.get('brightspace_token_expiry');

    if (!token) return null;

    // Check if token is expired
    if (expiry && Date.now() >= expiry) {
      // TODO: Implement refresh token logic
      this.ctx.logger.warn('Access token expired, refresh needed');
      return null;
    }

    return token;
  }

  /**
   * Check if user is authenticated
   */
  async isAuthenticated(): Promise<boolean> {
    const token = await this.getAccessToken();
    return !!token;
  }

  /**
   * Make authenticated API call
   */
  async apiCall(endpoint: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', data?: any, useTestApi: boolean = false): Promise<any> {
    const token = await this.getAccessToken();
    if (!token) {
      throw new Error('Not authenticated. Please authenticate first.');
    }

    const baseUrl = useTestApi ? this.testApiBaseUrl : this.apiBaseUrl;

    try {
      // Log the request for debugging
      if (method === 'POST' || method === 'PUT') {
        this.ctx.logger.info(`API ${method} ${endpoint}`, { data });
      }

      const response = await axios({
        method,
        url: `${baseUrl}${endpoint}`,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        data
      });
      return response.data;
    } catch (error: any) {
      this.ctx.logger.error(`API call failed: ${endpoint}`, error.response?.data || error.message);
      throw new Error(`Brightspace API error: ${error.response?.data?.Message || error.message}`);
    }
  }

  // ========== User Methods ==========

  /**
   * Get current user information
   */
  async getCurrentUser(useTestApi: boolean = false): Promise<any> {
    return await this.apiCall('/lp/1.0/users/whoami', 'GET', null, useTestApi);
  }

  // ========== Course Methods ==========

  /**
   * Get user's enrolled courses
   */
  async getCourses(useTestApi: boolean = false): Promise<any> {
    return await this.apiCall('/lp/1.0/enrollments/myenrollments/', 'GET', null, useTestApi);
  }

  /**
   * Get specific course details
   */
  async getCourse(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/lp/1.0/courses/${courseId}`, 'GET', null, useTestApi);
  }

  /**
   * Create a new course offering
   */
  async createCourse(courseData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall('/lp/1.0/courses/', 'POST', courseData, useTestApi);
  }

  /**
   * Update course properties
   */
  async updateCourse(courseId: number, courseData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/lp/1.0/courses/${courseId}`, 'PUT', courseData, useTestApi);
  }

  // ========== Content Methods ==========

  /**
   * Get course content structure (table of contents)
   */
  async getCourseContent(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/content/`, 'GET', null, useTestApi);
  }

  /**
   * Get specific content module
   */
  async getContentModule(courseId: number, moduleId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/content/modules/${moduleId}`, 'GET', null, useTestApi);
  }

  /**
   * Create a new content module
   */
  async createContentModule(courseId: number, moduleData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/content/modules/`, 'POST', moduleData, useTestApi);
  }

  /**
   * Create a content topic (HTML page, file, link, etc.)
   */
  async createContentTopic(courseId: number, moduleId: number, topicData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/content/modules/${moduleId}/structure/`, 'POST', topicData, useTestApi);
  }

  // ========== File Management ==========

  /**
   * Upload a file to course content
   */
  async uploadFile(courseId: number, file: any, useTestApi: boolean = false): Promise<any> {
    // This requires multipart form data, which needs special handling
    const token = await this.getAccessToken();
    if (!token) {
      throw new Error('Not authenticated');
    }

    const baseUrl = useTestApi ? this.testApiBaseUrl : this.apiBaseUrl;

    // TODO: Implement file upload with multipart/form-data
    throw new Error('File upload not yet implemented');
  }

  // ========== Discussion Methods ==========

  /**
   * Get discussion forums for a course
   */
  async getDiscussionForums(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/discussions/forums/`, 'GET', null, useTestApi);
  }

  /**
   * Create a discussion forum
   */
  async createDiscussionForum(courseId: number, forumData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/discussions/forums/`, 'POST', forumData, useTestApi);
  }

  // ========== Quiz Methods ==========

  /**
   * Get quizzes in a course
   */
  async getQuizzes(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/quizzes/`, 'GET', null, useTestApi);
  }

  /**
   * Create a quiz
   */
  async createQuiz(courseId: number, quizData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/quizzes/`, 'POST', quizData, useTestApi);
  }

  // ========== Assignment/Grade Methods ==========

  /**
   * Get grade objects (assignments, quizzes, etc.)
   */
  async getGradeObjects(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/grades/`, 'GET', null, useTestApi);
  }

  /**
   * Create a grade object (assignment)
   */
  async createGradeObject(courseId: number, gradeData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.0/${courseId}/grades/`, 'POST', gradeData, useTestApi);
  }

  // ========== Enrollment Methods ==========

  /**
   * Get enrollments for a course
   */
  async getCourseEnrollments(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/lp/1.0/${courseId}/enrollments/`, 'GET', null, useTestApi);
  }

  /**
   * Enroll a user in a course
   */
  async enrollUser(courseId: number, userId: number, roleId: number, useTestApi: boolean = false): Promise<any> {
    const enrollmentData = {
      OrgUnitId: courseId,
      UserId: userId,
      RoleId: roleId
    };
    return await this.apiCall(`/lp/1.0/enrollments/`, 'POST', enrollmentData, useTestApi);
  }

  /**
   * Post a news item (announcement) using multipart/mixed format
   * Required by Brightspace API for news items
   */
  async postNewsItem(courseId: number, newsItemData: any, useTestApi: boolean = false): Promise<any> {
    const token = await this.getAccessToken();
    if (!token) {
      throw new Error('Not authenticated. Please authenticate first.');
    }

    const baseUrl = useTestApi ? this.testApiBaseUrl : this.apiBaseUrl;
    const boundary = `----NewsItemBoundary${Date.now()}`;

    // Build multipart/mixed body
    const parts: string[] = [];

    // Part 1: JSON news item data
    parts.push(`--${boundary}`);
    parts.push('Content-Type: application/json');
    parts.push('');
    parts.push(JSON.stringify(newsItemData));

    // End boundary
    parts.push(`--${boundary}--`);
    parts.push('');

    const body = parts.join('\r\n');

    try {
      this.ctx.logger.info(`Posting news item with multipart/mixed`, { courseId, boundary });

      const response = await axios({
        method: 'POST',
        url: `${baseUrl}/le/1.75/${courseId}/news/`,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': `multipart/mixed; boundary=${boundary}`
        },
        data: body
      });

      return response.data;
    } catch (error: any) {
      this.ctx.logger.error(`News item POST failed`, error.response?.data || error.message);
      throw new Error(`Brightspace API error: ${error.response?.data?.Message || error.message}`);
    }
  }

  // ========== Survey Methods ==========

  /**
   * Get surveys in a course (Survey API requires v1.75+)
   */
  async getSurveys(courseId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.75/${courseId}/surveys/`, 'GET', null, useTestApi);
  }

  /**
   * Create a survey (Survey API requires v1.75+)
   */
  async createSurvey(courseId: number, surveyData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.75/${courseId}/surveys/`, 'POST', surveyData, useTestApi);
  }

  /**
   * Get a specific survey (Survey API requires v1.75+)
   */
  async getSurvey(courseId: number, surveyId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.75/${courseId}/surveys/${surveyId}`, 'GET', null, useTestApi);
  }

  /**
   * Update a survey (Survey API requires v1.75+)
   */
  async updateSurvey(courseId: number, surveyId: number, surveyData: any, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.75/${courseId}/surveys/${surveyId}`, 'PUT', surveyData, useTestApi);
  }

  /**
   * Delete a survey (Survey API requires v1.75+)
   */
  async deleteSurvey(courseId: number, surveyId: number, useTestApi: boolean = false): Promise<any> {
    return await this.apiCall(`/le/1.75/${courseId}/surveys/${surveyId}`, 'DELETE', null, useTestApi);
  }
}
