// Stores the GitHub App key, once it has been put on the server. A pipeline that asks for this credential gets a
// short-lived, read-only token for its own repository and nothing else.
import com.cloudbees.plugins.credentials.CredentialsScope
import com.cloudbees.plugins.credentials.SystemCredentialsProvider
import com.cloudbees.plugins.credentials.domains.Domain
import hudson.util.Secret
import org.jenkinsci.plugins.github_branch_source.GitHubAppCredentials
import org.jenkinsci.plugins.github_branch_source.app_credentials.AccessInferredRepository
import org.jenkinsci.plugins.github_branch_source.app_credentials.DefaultPermissionsStrategy

def key = new File('/run/secrets/github-app-key')
def store = SystemCredentialsProvider.getInstance()
def id = 'github-vitruvyan-jenkins-app'
store.getCredentials().removeAll { it.respondsTo('getId') && it.getId() == id }
if (key.exists()) {
    def app = new GitHubAppCredentials(CredentialsScope.GLOBAL, id, 'Vitruvyan CI GitHub App', '5000070', Secret.fromString(key.text))
    app.setRepositoryAccessStrategy(new AccessInferredRepository())
    app.setDefaultPermissionsStrategy(DefaultPermissionsStrategy.CONTENTS_READ)
    store.getCredentials().add(app)
}
store.save()
