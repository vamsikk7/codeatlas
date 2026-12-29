/**
 * F12 (2026-12-29): a Django class-based view whose `as_view()` takes
 * arguments was not detected.
 *
 * The CBV patterns required empty parentheses (`.as_view()`), so DRF's own
 * `path('login/', views.LoginView.as_view(template_name='rest_framework/login.html'))`
 * produced no entry point while `logout/` (plain `as_view()`) did. Passing
 * `template_name`, `extra_context` or `success_url` to `as_view()` is common.
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';

const rows = (src: string, file = 'app/urls.py') =>
    detectFrameworkApis(src, file, 'python').map((a) => `${a.method} ${a.route} ${a.handlerName}`).sort();

describe('Django CBV with as_view(arguments) (F12)', () => {
    it('detects path() with as_view(kwargs)', () => {
        const src = `
from django.contrib.auth import views
from django.urls import path

app_name = 'rest_framework'
urlpatterns = [
    path('login/', views.LoginView.as_view(template_name='rest_framework/login.html'), name='login'),
    path('logout/', views.LogoutView.as_view(), name='logout'),
]
`;
        expect(rows(src, 'rest_framework/urls.py')).toEqual(['GET /login/ LoginView', 'GET /logout/ LogoutView']);
    });

    it('detects re_path() with as_view(kwargs) across lines', () => {
        const src = `
from django.urls import re_path
from . import views

urlpatterns = [
    re_path(r'^done/$', views.DoneView.as_view(
        template_name='done.html',
        extra_context={'title': 'Done'},
    )),
]
`;
        expect(rows(src)).toEqual(['GET /done/ DoneView']);
    });
});
