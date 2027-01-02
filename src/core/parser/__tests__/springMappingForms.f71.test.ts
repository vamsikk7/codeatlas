/**
 * F71 (2027-01-02): Spring mappings whose path is not a lone string were missed. spring-petclinic's
 * `@GetMapping({ "/vets" })` (VetController) was the 17th mapping CodeAtlas did not list; `value = "/x", produces = …`
 * and `path = "/x"` forms were missed the same way.
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';

const routes = (code: string) => detectFrameworkApis(code, 'src/main/java/demo/DemoController.java', 'java').map((a) => `${a.method} ${a.route}`).sort();

describe('Spring mapping forms (F71)', () => {
    it('reads a path in braces, value =, path = and extra attributes', () => {
        const code = `
package demo;
@RestController
class DemoController {
    @GetMapping({ "/vets" })
    public String vets() { return "v"; }

    @GetMapping(value = "/owners", produces = "application/json")
    public String owners() { return "o"; }

    @PostMapping(path = "/pets")
    public String pets() { return "p"; }

    @DeleteMapping(value = { "/visits/{id}" })
    public void visit() { }

    @GetMapping("/plain")
    public String plain() { return "x"; }
}
`;
        expect(routes(code)).toEqual(['DELETE /visits/{id}', 'GET /owners', 'GET /plain', 'GET /vets', 'POST /pets']);
    });

    it('treats attributes without a path as the class path, not as a route string', () => {
        const code = `
package demo;
@RestController
class DemoController {
    @GetMapping(produces = "text/plain")
    public String root() { return "r"; }
}
`;
        expect(routes(code)).toEqual(['GET /']);
    });
});
